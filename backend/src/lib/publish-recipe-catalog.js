// Explicit publication, separate from migrations. Only approved IDs; never a name-based query.
const { createHash } = require('crypto');
const catalogId = sourceId => `catalog-${createHash('sha256').update(sourceId).digest('hex').slice(0, 32)}`;

function publishRecipeCatalog(db, manifest, { apply = false } = {}) {
    if (manifest?.version !== 1 || !manifest.sourceOrgId || !Array.isArray(manifest.recipeIds)
        || !manifest.recipeIds.length || manifest.recipeIds.some(id => typeof id !== 'string' || !id)
        || new Set(manifest.recipeIds).size !== manifest.recipeIds.length) throw new Error('Manifiesto de recetas inválido');
    return db.transaction(() => {
        const find = db.prepare('SELECT * FROM recipes WHERE id = ? AND org_id = ? AND deactivated_at IS NULL');
        const lines = db.prepare(`SELECT ri.*, i.org_id AS food_owner, i.deactivated_at AS food_inactive,
            i.id AS food_id FROM recipe_ingredients ri LEFT JOIN ingredients i ON i.id = ri.ingredient_id
            WHERE ri.recipe_id = ? ORDER BY ri.rowid`);
        const existing = db.prepare('SELECT id FROM recipes WHERE org_id IS NULL AND source_recipe_id = ?');
        const insert = db.prepare(`INSERT INTO recipes
            (id, org_id, source_recipe_id, name, category_id, instructions, notes, created_at, updated_at)
            VALUES (@id, NULL, @sourceId, @name, @category, @instructions, '', @created, @updated)`);
        const addLine = db.prepare('INSERT INTO recipe_ingredients (id, recipe_id, ingredient_id, grams) VALUES (?, ?, ?, ?)');
        const ready = manifest.recipeIds.map(sourceId => {
            const previous = existing.get(sourceId);
            if (previous) return { previous };
            const row = find.get(sourceId, manifest.sourceOrgId);
            if (!row) throw new Error(`Falta receta aprobada activa: ${sourceId}`);
            const items = lines.all(sourceId);
            if (!items.length || items.some(i => !i.food_id || i.food_owner !== null || i.food_inactive
                || !Number.isFinite(i.grams) || i.grams <= 0)) throw new Error(`Receta no publicable: ${sourceId}`);
            return { row, items, previous: null };
        });
        let created = 0;
        for (const { row, items, previous } of ready) {
            if (previous) continue;
            created++;
            if (!apply) continue;
            const id = catalogId(row.id);
            insert.run({ id, sourceId: row.id, name: row.name, category: row.category_id,
                instructions: row.instructions || '', created: row.created_at, updated: row.updated_at });
            for (const line of items) addLine.run(catalogId(`${row.id}|${line.ingredient_id}`), id, line.ingredient_id, line.grams);
        }
        return { selected: ready.length, existing: ready.length - created, created, applied: apply };
    })();
}
module.exports = { publishRecipeCatalog, catalogId };
