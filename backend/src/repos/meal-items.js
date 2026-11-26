// Elementos de cada comida (una comida es una lista). Lo usan el planificador semanal y los planes del paciente.
// Guardar no borra: lo que sale se desactiva, lo que sigue igual no se toca. Las tablas viejas (una receta por
// comida) se espejan con UPDATE/INSERT, nunca con DELETE; el espejo es la primera receta activa de la comida.
const { db } = require('../db/connection');
const { newId, nowIso, badRequest } = require('../lib/http');
const { DAYS, MEAL_TYPES } = require('../constants');

const SCOPES = {
    planner: { items: 'week_planner_items', parent: 'planner_id', mirror: 'week_planner_meals', mirrorDay: 'day', mirrorMeal: 'meal_type' },
    plan: { items: 'patient_plan_items', parent: 'patient_plan_id', mirror: 'patient_plan_meals', mirrorDay: 'day_of_week', mirrorMeal: 'meal_type' }
};
const UNUSABLE = 'Hay un alimento o receta que no está disponible en este consultorio';
const SLOTS = DAYS.flatMap(day => MEAL_TYPES.map(meal => ({ day, meal })));

const recipeUsable = db.prepare('SELECT 1 FROM recipes WHERE id = @id AND (org_id IS NULL OR org_id = @orgId) AND deactivated_at IS NULL');
const foodUsable = db.prepare('SELECT 1 FROM ingredients WHERE id = @id AND (org_id IS NULL OR org_id = @orgId) AND deactivated_at IS NULL');

const toItem = (row) => ({
    id: row.id, day: row.day, mealType: row.meal_type, position: row.position, kind: row.kind,
    recipeId: row.recipe_id, recipeName: row.recipe_name ?? null,
    ingredientId: row.ingredient_id, ingredientName: row.ingredient_name ?? null, grams: row.grams,
    customLines: row.custom_lines ? JSON.parse(row.custom_lines) : null
});

// Active elements of each parent, in meal order, then position
function listActive(scope, parentIds) {
    const s = SCOPES[scope];
    if (!parentIds.length) return new Map();
    const rows = db.prepare(`
        SELECT i.*, r.name AS recipe_name, f.name AS ingredient_name
        FROM ${s.items} i LEFT JOIN recipes r ON r.id = i.recipe_id LEFT JOIN ingredients f ON f.id = i.ingredient_id
        WHERE i.${s.parent} IN (${parentIds.map(() => '?').join(',')}) AND i.deactivated_at IS NULL
        ORDER BY i.day, i.meal_type, i.position, i.rowid
    `).all(...parentIds);
    const byParent = new Map(parentIds.map(id => [id, []]));
    for (const row of rows) byParent.get(row[s.parent]).push(toItem(row));
    if (scope === 'plan') addLegacyPlanItems(parentIds, byParent);
    return byParent;
}

// A plan saved before 3b has no element rows: its meals are read from patient_plan_meals, one element per meal.
// Nothing is stored for them (the design does not copy old plans).
function addLegacyPlanItems(parentIds, byParent) {
    const marks = parentIds.map(() => '?').join(',');
    const withRows = new Set(db.prepare(`SELECT DISTINCT patient_plan_id AS id FROM patient_plan_items WHERE patient_plan_id IN (${marks})`)
        .all(...parentIds).map(r => r.id));
    const legacy = db.prepare(`SELECT m.id, m.patient_plan_id, m.day_of_week, m.meal_type, m.recipe_id, r.name AS recipe_name
        FROM patient_plan_meals m LEFT JOIN recipes r ON r.id = m.recipe_id
        WHERE m.patient_plan_id IN (${marks}) AND m.recipe_id IS NOT NULL ORDER BY m.day_of_week, m.meal_type`).all(...parentIds);
    for (const row of legacy) {
        if (withRows.has(row.patient_plan_id)) continue;
        byParent.get(row.patient_plan_id).push(toItem({ id: row.id, day: row.day_of_week, meal_type: row.meal_type, position: 1,
            kind: 'recipe', recipe_id: row.recipe_id, recipe_name: row.recipe_name, ingredient_id: null, ingredient_name: null,
            grams: null, custom_lines: null, patient_plan_id: row.patient_plan_id }));
    }
}

const listFor = (scope, parentId) => listActive(scope, [parentId]).get(parentId);

// Rows that need no check: the same element already active in the same meal
const keyOf = (el) => JSON.stringify([el.kind, el.recipeId ?? null, el.ingredientId ?? null, el.grams ?? null, el.customLines ?? null]);
const keyOfRow = (row) => keyOf({ kind: row.kind, recipeId: row.recipe_id, ingredientId: row.ingredient_id, grams: row.grams,
    customLines: row.custom_lines ? JSON.parse(row.custom_lines) : null });

// Every id a list uses must belong to this consultorio or to the common catalog, and be active
function checkNew(orgId, el) {
    if (el.kind === 'recipe' && !recipeUsable.get({ id: el.recipeId, orgId })) throw badRequest(UNUSABLE);
    if (el.kind === 'food' && !foodUsable.get({ id: el.ingredientId, orgId })) throw badRequest(UNUSABLE);
    for (const line of el.customLines || []) if (!foodUsable.get({ id: line.ingredientId, orgId })) throw badRequest(UNUSABLE);
}


const insertItem = (s, parentId, slot, position, el, now, userId) => {
    db.prepare(`INSERT INTO ${s.items} (id, ${s.parent}, day, meal_type, position, kind, recipe_id, ingredient_id, grams, custom_lines, created_at)
        VALUES (@id, @parent, @day, @meal, @position, @kind, @recipeId, @ingredientId, @grams, @customLines, @now)`).run({
        id: newId(), parent: parentId, day: slot.day, meal: slot.meal, position, kind: el.kind,
        recipeId: el.recipeId ?? null, ingredientId: el.ingredientId ?? null, grams: el.kind === 'food' ? el.grams : null,
        customLines: el.kind === 'recipe' && el.customLines ? JSON.stringify(el.customLines) : null, now
    });
};

// One meal: keeps the elements that are still there, deactivates the ones that left, adds the new ones.
// strict: new elements must be usable (API of the new format); lenient: unusable ones are skipped (old format).
function writeSlot(scope, parentId, slot, desired, ctx, { strict, trusted = false }) {
    const s = SCOPES[scope];
    const now = nowIso();
    const current = db.prepare(`SELECT * FROM ${s.items} WHERE ${s.parent} = ? AND day = ? AND meal_type = ? AND deactivated_at IS NULL ORDER BY position, rowid`)
        .all(parentId, slot.day, slot.meal);
    const used = new Set();
    desired.forEach((el, index) => {
        const position = index + 1;
        const hit = current.findIndex((row, j) => !used.has(j) && keyOfRow(row) === keyOf(el));
        if (hit !== -1) {
            used.add(hit);
            if (current[hit].position !== position) db.prepare(`UPDATE ${s.items} SET position = ? WHERE id = ?`).run(position, current[hit].id);
            return;
        }
        if (!trusted) {
            if (strict) checkNew(ctx.orgId, el);
            else if (el.kind === 'recipe' ? !recipeUsable.get({ id: el.recipeId, orgId: ctx.orgId }) : !foodUsable.get({ id: el.ingredientId, orgId: ctx.orgId })) return;
        }
        insertItem(s, parentId, slot, position, el, now, ctx.userId);
    });
    current.forEach((row, j) => {
        if (used.has(j)) return;
        db.prepare(`UPDATE ${s.items} SET deactivated_at = ?, deactivated_by = ? WHERE id = ?`).run(now, ctx.userId ?? null, row.id);
    });
}

// First save in the new format of a plan saved before 3b: its meals become element rows, so what the plan shows
// and what it stores are the same from then on. Only plans with no element rows at all are touched, and the
// migration never does this (old plans are read, not copied, until they are saved).
function materializeLegacy(scope, parentId) {
    if (scope !== 'plan') return;
    if (db.prepare('SELECT 1 FROM patient_plan_items WHERE patient_plan_id = ? LIMIT 1').get(parentId)) return;
    rebuildFromLegacy(SCOPES.plan, parentId, nowIso());
}

// The new format: the list is the whole week. Slots not in the list lose their elements (deactivated).
// trusted: the elements come from the week's own active rows (a plan made from the week), so they are not re-checked
function applyItems(scope, parentId, elements, ctx, { trusted = false } = {}) {
    materializeLegacy(scope, parentId);
    const bySlot = new Map();
    for (const el of elements) {
        const k = `${el.day}|${el.mealType}`;
        if (!bySlot.has(k)) bySlot.set(k, []);
        bySlot.get(k).push({ kind: el.kind, recipeId: el.recipeId ?? null, ingredientId: el.ingredientId ?? null,
            grams: el.kind === 'food' ? el.grams : null, customLines: el.kind === 'recipe' ? (el.customLines ?? null) : null });
    }
    for (const slot of SLOTS) {
        const desired = bySlot.get(`${slot.day}|${slot.meal}`) || [];
        const hasOld = db.prepare(`SELECT 1 FROM ${SCOPES[scope].items} WHERE ${SCOPES[scope].parent} = ? AND day = ? AND meal_type = ? AND deactivated_at IS NULL LIMIT 1`)
            .get(parentId, slot.day, slot.meal);
        if (desired.length || hasOld) writeSlot(scope, parentId, { day: slot.day, meal: slot.meal }, desired, ctx, { strict: true, trusted });
    }
}

// The old format: { day: { meal: recipeId } }. Each meal gets that recipe first and keeps its foods in order.
// The route has already left out the recipes this consultorio cannot use (skipped and reported, as before).
function applyRecipes(scope, parentId, weekRecipes, ctx) {
    materializeLegacy(scope, parentId);
    for (const slot of SLOTS) {
        const wanted = weekRecipes?.[slot.day]?.[slot.meal] || null;
        const current = db.prepare(`SELECT * FROM ${SCOPES[scope].items} WHERE ${SCOPES[scope].parent} = ? AND day = ? AND meal_type = ? AND deactivated_at IS NULL ORDER BY position, rowid`)
            .all(parentId, slot.day, slot.meal);
        const recipeRows = current.filter(r => r.kind === 'recipe');
        if (!wanted && !recipeRows.length) continue;
        const row = wanted ? recipeRows.find(r => r.recipe_id === wanted) : null;
        const desired = [];
        if (wanted) desired.push({ kind: 'recipe', recipeId: wanted, customLines: row?.custom_lines ? JSON.parse(row.custom_lines) : null });
        for (const r of current) if (r.kind === 'food') desired.push({ kind: 'food', ingredientId: r.ingredient_id, grams: r.grams, recipeId: null, customLines: null });
        writeSlot(scope, parentId, slot, desired, ctx, { strict: false });
    }
}

// Mirror in the old table: the meal's first active recipe. Updates rows, never deletes them.
function mirror(scope, parentId) {
    const s = SCOPES[scope];
    const first = new Map();
    for (const row of db.prepare(`SELECT day, meal_type, recipe_id FROM ${s.items} WHERE ${s.parent} = ? AND deactivated_at IS NULL AND kind = 'recipe' ORDER BY position, rowid`).all(parentId)) {
        const k = `${row.day}|${row.meal_type}`;
        if (!first.has(k)) first.set(k, row.recipe_id);
    }
    const now = nowIso();
    for (const slot of SLOTS) {
        const value = first.get(`${slot.day}|${slot.meal}`) ?? null;
        if (scope === 'planner') {
            const rows = db.prepare(`SELECT id, recipe_id FROM week_planner_meals WHERE planner_id = ? AND day = ? AND meal_type = ? ORDER BY rowid`).all(parentId, slot.day, slot.meal);
            if (!rows.length) {
                if (value) db.prepare('INSERT INTO week_planner_meals (id, planner_id, day, meal_type, recipe_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(newId(), parentId, slot.day, slot.meal, value, now);
                continue;
            }
            if (rows[0].recipe_id !== value) db.prepare('UPDATE week_planner_meals SET recipe_id = ? WHERE id = ?').run(value, rows[0].id);
            // Repeated rows of the same meal keep their line but no recipe: nothing is deleted
            db.prepare('UPDATE week_planner_meals SET recipe_id = NULL WHERE planner_id = ? AND day = ? AND meal_type = ? AND id <> ? AND recipe_id IS NOT NULL')
                .run(parentId, slot.day, slot.meal, rows[0].id);
        } else {
            if (value) {
                db.prepare(`INSERT INTO patient_plan_meals (id, patient_plan_id, day_of_week, meal_type, recipe_id) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT (patient_plan_id, day_of_week, meal_type) DO UPDATE SET recipe_id = excluded.recipe_id`).run(newId(), parentId, slot.day, slot.meal, value);
            } else {
                db.prepare('UPDATE patient_plan_meals SET recipe_id = NULL WHERE patient_plan_id = ? AND day_of_week = ? AND meal_type = ? AND recipe_id IS NOT NULL')
                    .run(parentId, slot.day, slot.meal);
            }
        }
    }
}

// Restoring a backup: the elements of each parent in the backup become the backup's (reactivated or added by id);
// the active ones the backup does not have are deactivated. Old backups (no element table) rebuild them from the
// restored old table.
// Elements rebuilt from the one-recipe-per-meal table (the mirror): one element per recipe, in stored order
function rebuildFromLegacy(s, parentId, now) {
    const legacy = db.prepare(`SELECT ${s.mirrorDay} AS day, ${s.mirrorMeal} AS meal, recipe_id FROM ${s.mirror} WHERE ${s.parent} = ? AND recipe_id IS NOT NULL ORDER BY rowid`).all(parentId);
    const seen = new Map();
    for (const row of legacy) {
        const k = `${row.day}|${row.meal}`;
        seen.set(k, (seen.get(k) || 0) + 1);
        db.prepare(`INSERT INTO ${s.items} (id, ${s.parent}, day, meal_type, position, kind, recipe_id, created_at) VALUES (?, ?, ?, ?, ?, 'recipe', ?, ?)`)
            .run(newId(), parentId, row.day, row.meal, seen.get(k), row.recipe_id, now);
    }
}

// onlyMissing (browser data import): a parent with no active elements gets them from the old table; the rest is left as is
function reconcileRestored(scope, parentIds, backupRows, hasItemsTable, ctx, { onlyMissing = false } = {}) {
    const s = SCOPES[scope];
    const now = nowIso();
    for (const parentId of parentIds) {
        const hasActive = !!db.prepare(`SELECT 1 FROM ${s.items} WHERE ${s.parent} = ? AND deactivated_at IS NULL LIMIT 1`).get(parentId);
        if (onlyMissing) {
            if (hasItemsTable || hasActive) continue;
            rebuildFromLegacy(s, parentId, now);
        } else if (hasItemsTable) {
            const kept = new Set(backupRows.filter(r => r[s.parent] === parentId).map(r => r.id));
            for (const row of db.prepare(`SELECT id FROM ${s.items} WHERE ${s.parent} = ? AND deactivated_at IS NULL`).all(parentId)) {
                if (!kept.has(row.id)) db.prepare(`UPDATE ${s.items} SET deactivated_at = ?, deactivated_by = ? WHERE id = ?`).run(now, ctx.userId ?? null, row.id);
            }
        } else {
            db.prepare(`UPDATE ${s.items} SET deactivated_at = ?, deactivated_by = ? WHERE ${s.parent} = ? AND deactivated_at IS NULL`).run(now, ctx.userId ?? null, parentId);
            rebuildFromLegacy(s, parentId, now);
        }
    }
}

module.exports = { SCOPES, listActive, listFor, applyItems, applyRecipes, mirror, reconcileRestored, checkNew, UNUSABLE };
