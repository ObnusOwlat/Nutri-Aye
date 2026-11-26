// A missing catalog recipe restores as a private copy, never as a new global row.
const { db } = require('../db/connection');
const { createHash } = require('crypto');
const { newId } = require('../lib/http');
const { ownerOf } = require('./tables');

function restoreRecipeCopies(ctx, backup) {
    const ids = new Map();
    const foods = new Map();
    for (const row of backup.tables.ingredients || []) {
        if (row.org_id !== null || ownerOf('ingredients', row.id) !== undefined) continue;
        // Stable per consultorio without adding schema/columns to legacy backups.
        foods.set(row.id, `restore-food-${createHash('sha256').update(JSON.stringify([ctx.orgId, row.id])).digest('hex')}`);
    }
    for (const row of backup.tables.recipes || []) {
        if (row.org_id !== null || ownerOf('recipes', row.id) !== undefined) continue;
        const previous = db.prepare('SELECT id FROM recipes WHERE org_id = ? AND source_recipe_id = ? ORDER BY id LIMIT 1').get(ctx.orgId, row.id);
        ids.set(row.id, previous?.id || newId());
    }
    const replace = value => {
        if (typeof value === 'string') return ids.get(value) || foods.get(value) || value;
        if (Array.isArray(value)) return value.map(replace);
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replace(v)]));
        return value;
    };
    const tables = {};
    for (const [name, rows] of Object.entries(backup.tables)) {
        tables[name] = rows.map(original => {
            const row = { ...original };
            if (name === 'recipes' && ids.has(row.id)) {
                row.id = ids.get(row.id);
                row.source_recipe_id = original.id;
            }
            if (name === 'ingredients' && foods.has(row.id)) row.id = foods.get(row.id);
            if ('ingredient_id' in row) row.ingredient_id = foods.get(row.ingredient_id) || row.ingredient_id;
            if (typeof row.custom_lines === 'string') {
                try { row.custom_lines = JSON.stringify(replace(JSON.parse(row.custom_lines))); } catch { /* preserve legacy JSON */ }
            }
            if (name === 'recipe_ingredients' && (ids.has(row.recipe_id) || foods.has(original.ingredient_id))) {
                row.id = `restore-${createHash('sha256').update(`${ids.get(row.recipe_id) || row.recipe_id}|${row.ingredient_id}`).digest('hex').slice(0, 32)}`;
            }
            if ('recipe_id' in row) row.recipe_id = ids.get(row.recipe_id) || row.recipe_id;
            // IDs inside day/weekly templates are JSON, not foreign-key columns.
            for (const key of ['week_plan', 'meals']) {
                if (typeof row[key] !== 'string') continue;
                try { row[key] = JSON.stringify(replace(JSON.parse(row[key]))); } catch { /* validator handles malformed payloads elsewhere */ }
            }
            return row;
        });
    }
    return { ...backup, tables };
}

// Back up only common recipes referenced by this consultorio, not unrelated catalog entries.
function appendCatalogDependencies(tables) {
    const ids = new Set();
    for (const name of ['week_planner_meals', 'patient_plan_meals', 'meal_checks', 'week_planner_items', 'patient_plan_items']) {
        for (const row of tables[name] || []) if (row.recipe_id) ids.add(row.recipe_id);
    }
    const collect = value => {
        if (typeof value === 'string') ids.add(value);
        else if (value && typeof value === 'object') Object.values(value).forEach(collect);
    };
    const foods = new Set();
    for (const [name, field] of [['diet_templates', 'week_plan'], ['day_templates', 'meals']]) {
        for (const row of tables[name] || []) {
            if (!row[field]) continue;
            try {
                const week = JSON.parse(row[field]);
                collect(week);
                // Format 2 templates: their catalog foods travel with the backup as well
                if (week?.version === 2) for (const meals of Object.values(week.days || {})) for (const list of Object.values(meals || {})) {
                    for (const el of list || []) if (el?.ingredientId) foods.add(el.ingredientId);
                }
            } catch { /* Preserve malformed legacy JSON verbatim in the backup. */ }
        }
    }
    const known = new Set(tables.ingredients.map(i => i.id));
    for (const id of foods) {
        if (known.has(id)) continue;
        const food = db.prepare('SELECT * FROM ingredients WHERE id = ? AND org_id IS NULL').get(id);
        if (!food) continue; // a private food of another consultorio never travels: the import refuses it
        known.add(id);
        tables.ingredients.push(food);
        tables.ingredient_portions.push(...db.prepare('SELECT * FROM ingredient_portions WHERE ingredient_id = ?').all(id));
    }
    for (const id of ids) {
        const recipe = db.prepare('SELECT * FROM recipes WHERE id = ? AND org_id IS NULL').get(id);
        if (!recipe) continue;
        tables.recipes.push({ ...recipe, source_recipe_id: null });
        const lines = db.prepare('SELECT * FROM recipe_ingredients WHERE recipe_id = ?').all(id);
        tables.recipe_ingredients.push(...lines);
        for (const line of lines) {
            if (known.has(line.ingredient_id)) continue;
            const food = db.prepare('SELECT * FROM ingredients WHERE id = ? AND org_id IS NULL').get(line.ingredient_id);
            if (!food) throw new Error('Una receta común tiene un alimento fuera del catálogo');
            known.add(food.id);
            tables.ingredients.push(food);
            tables.ingredient_portions.push(...db.prepare('SELECT * FROM ingredient_portions WHERE ingredient_id = ?').all(food.id));
        }
    }
}

// Portion IDs are installation-local integers, not portable identities. Only the
// parent food grants ownership; an occupied number must never skip or overwrite it.
function restorePortion(ctx, row, incomingMax) {
    if (ownerOf('ingredients', row.ingredient_id) !== ctx.orgId) return row;
    const current = db.prepare('SELECT ingredient_id FROM ingredient_portions WHERE id = ?').get(row.id);
    if (!current || current.ingredient_id === row.ingredient_id) return row;
    const fields = ['ingredient_id', 'amount', 'unit', 'modifier', 'gram_weight', 'sequence'];
    const previous = db.prepare(`SELECT id FROM ingredient_portions WHERE ${fields.map(k => `${k} IS @${k}`).join(' AND ')} ORDER BY id LIMIT 1`)
        .get(Object.fromEntries(fields.map(k => [k, row[k] ?? null])));
    // Reserve incoming IDs too: a newly allocated number must not steal a later row's ID.
    const max = Math.max(incomingMax, db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM ingredient_portions').get().n);
    return { ...row, id: previous?.id ?? max + 1 };
}

// Rows already in the catalog, and incoming children of that catalog, stay read-only.
function catalogRow(name, row) {
    if (name === 'nutrients') return true; // Consultorio imports never write global definitions.
    if (name === 'ingredient_nutrients') return ownerOf('ingredients', row.ingredient_id) === null;
    if (['ingredients', 'recipes'].includes(name)) return ownerOf(name, row.id) === null;
    if (name === 'recipe_ingredients') return ownerOf('recipe_ingredients', row.id) === null || ownerOf('recipes', row.recipe_id) === null;
    if (name === 'ingredient_portions') return ownerOf('ingredient_portions', row.id) === null || ownerOf('ingredients', row.ingredient_id) === null;
    return false;
}
module.exports = { appendCatalogDependencies, restoreRecipeCopies, restorePortion, catalogRow };
