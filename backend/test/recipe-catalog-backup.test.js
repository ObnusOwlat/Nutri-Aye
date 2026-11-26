const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, db, admin, sessionFor, createIngredient, createRecipe, createPatient } = require('./helpers');
const { publishRecipeCatalog, catalogId } = require('../src/lib/publish-recipe-catalog');

async function fixture() {
    const source = sessionFor();
    const food = await createIngredient({}, source);
    db.prepare('UPDATE ingredients SET org_id = NULL WHERE id = ?').run(food.id);
    const recipe = await createRecipe(food.id, {}, source);
    publishRecipeCatalog(db, { version: 1, sourceOrgId: source.orgId, recipeIds: [recipe.id] }, { apply: true });
    return { source, food, id: catalogId(recipe.id) };
}
const clone = value => JSON.parse(JSON.stringify(value));

test('backup exports catalog dependencies and restores references without updating global rows', async () => {
    const { id, food } = await fixture();
    const patient = await createPatient();
    const planner = (await api().post('/api/planner').send({ patientId: patient.id })).body.data;
    await api().put(`/api/planner/${planner.id}`).send({ meals: [{ day: 'monday', mealType: 'lunch', recipeId: id }] });
    const before = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id);
    const lines = db.prepare('SELECT * FROM recipe_ingredients WHERE recipe_id = ?').all(id);
    const snapshot = (await api().get('/api/backup/export')).body;
    assert.deepEqual(snapshot.tables.recipes.filter(r => r.org_id === null).map(r => r.id), [id]);
    assert.equal(snapshot.version, 7);
    assert.ok(snapshot.tables.recipes.some(r => r.id === id && r.org_id === null));
    assert.ok(snapshot.tables.ingredients.some(i => i.id === food.id));
    const malicious = clone(snapshot);
    malicious.tables.recipes.find(r => r.id === id).name = 'No sobrescribir catálogo';
    malicious.tables.recipe_ingredients.find(l => l.recipe_id === id).grams = 9999;
    malicious.tables.recipe_ingredients.push({ id: 'nueva-linea-hostil', recipe_id: id, ingredient_id: food.id, grams: 300 });
    const restored = await api().post('/api/backup/import').send(malicious);
    assert.equal(restored.status, 200, restored.body.error);
    assert.deepEqual(db.prepare('SELECT * FROM recipes WHERE id = ?').get(id), before);
    assert.deepEqual(db.prepare('SELECT * FROM recipe_ingredients WHERE recipe_id = ?').all(id), lines);
    assert.equal(db.prepare('SELECT recipe_id FROM week_planner_meals WHERE planner_id = ?').get(planner.id).recipe_id, id);
    const other = sessionFor();
    const catalogOnly = { ...snapshot, tables: Object.fromEntries(['recipes', 'recipe_ingredients', 'ingredients', 'ingredient_portions'].map(t => [t, snapshot.tables[t]])) };
    assert.equal((await api(other).post('/api/backup/import').send(catalogOnly)).status, 200);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM recipes WHERE org_id = ?').get(other.orgId).n, 0);
});

test('missing common restores with NEW private ID and remaps plans, history and template JSON; repeat is stable', async () => {
    const { id } = await fixture();
    db.prepare('INSERT INTO day_templates (id, org_id, name, meals, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run('fictional-dependency', admin.orgId, 'Día ficticio', JSON.stringify({ lunch: id }), '2026-11-02', '2026-11-02');
    const exported = (await api().get('/api/backup/export')).body;
    const snapshot = { ...exported, tables: {
        ingredients: exported.tables.ingredients,
        recipes: exported.tables.recipes.filter(r => r.id === id),
        recipe_ingredients: exported.tables.recipe_ingredients.filter(r => r.recipe_id === id),
        patients: [{ id: 'restore-fictional-p', first_name: 'Ficticio', last_name: 'Respaldo' }],
        week_planner: [{ id: 'restore-fictional-wp', patient_id: 'restore-fictional-p' }],
        week_planner_meals: [{ id: 'restore-fictional-meal', planner_id: 'restore-fictional-wp', day: 'monday', meal_type: 'lunch', recipe_id: id }],
        day_templates: [{ id: 'restore-fictional-day', name: 'Día ficticio', created_at: '2026-11-02', updated_at: '2026-11-02', meals: JSON.stringify({ lunch: id }) }],
        diet_templates: [{ id: 'restore-fictional-week', name: 'Semana ficticia', created_at: '2026-11-02', updated_at: '2026-11-02', goal: 'maintenance', daily_target: 2000, week_plan: JSON.stringify({ monday: { lunch: id } }) }]
    } };
    // Simulate an installation without this catalog using only the in-memory fictional fixture.
    db.prepare('DELETE FROM recipe_ingredients WHERE recipe_id = ?').run(id);
    db.prepare('DELETE FROM recipes WHERE id = ?').run(id);
    const result = await api().post('/api/backup/import').send(snapshot);
    assert.equal(result.status, 200, result.body.error);
    const copiedId = db.prepare('SELECT recipe_id FROM week_planner_meals WHERE id = ?').get('restore-fictional-meal').recipe_id;
    assert.notEqual(copiedId, id);
    const copy = db.prepare('SELECT * FROM recipes WHERE id = ?').get(copiedId);
    assert.equal(copy.org_id, admin.orgId);
    assert.equal(db.prepare('SELECT 1 FROM recipes WHERE id = ?').get(id), undefined, 'never recreates catalog');
    assert.equal(JSON.parse(db.prepare('SELECT meals FROM day_templates WHERE id = ?').get('restore-fictional-day').meals).lunch, copiedId);
    assert.equal(JSON.parse(db.prepare('SELECT week_plan FROM diet_templates WHERE id = ?').get('restore-fictional-week').week_plan).monday.lunch, copiedId);
    assert.equal((await api().post('/api/backup/import').send(snapshot)).status, 200);
    assert.equal(db.prepare('SELECT recipe_id FROM week_planner_meals WHERE id = ?').get('restore-fictional-meal').recipe_id, copiedId);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM recipe_ingredients WHERE recipe_id = ?').get(copiedId).n, snapshot.tables.recipe_ingredients.length);
    const other = sessionFor();
    assert.equal((await api(other).get(`/api/recipes/${copiedId}`)).status, 404);
});

test('catalog support does not relax private reference ownership; versions 4/5 remain accepted', async () => {
    const other = sessionFor();
    const food = await createIngredient({}, other);
    const recipe = await createRecipe(food.id, {}, other);
    const attack = { format: 'nutri-aye-backup', version: 6, tables: { recipe_ingredients: [{ id: 'private-reference-attack', recipe_id: recipe.id, ingredient_id: food.id, grams: 10 }] } };
    assert.equal((await api().post('/api/backup/import').send(attack)).status, 400);
    for (const version of [4, 5]) assert.equal((await api().post('/api/backup/import').send({ format: 'nutri-aye-backup', version, tables: {} })).status, 200);
});
