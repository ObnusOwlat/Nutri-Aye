const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, db, admin, sessionFor, createIngredient, createRecipe, createPatient } = require('./helpers');
const { convert } = require('../src/migration/browser');
const { publishRecipeCatalog, catalogId } = require('../src/lib/publish-recipe-catalog');

test('saving a patient plan preserves meals with its own deactivated recipe', async () => {
    const food = await createIngredient();
    const recipe = await createRecipe(food.id);
    const active = await createRecipe(food.id, { name: 'Receta activa de control' });
    const patient = await createPatient();
    const weekPlan = { monday: { lunch: recipe.id, dinner: active.id } };
    const plan = (await api().post(`/api/patients/${patient.id}/plans`).send({ name: 'Plan ficticio', weekPlan })).body.data;
    await api().delete(`/api/recipes/${recipe.id}`);
    const result = await api().put(`/api/patients/${patient.id}/plans/${plan.id}`).send({ weekPlan });
    assert.equal(result.status, 200);
    assert.equal(result.body.data.weekPlan.monday.dinner, active.id, 'active control remains');
    assert.equal(result.body.data.weekPlan.monday.lunch, recipe.id, 'deactivation must not erase the existing meal');
});

test('legacy browser import preserves references to its own deactivated recipe', async () => {
    const food = await createIngredient();
    const recipe = await createRecipe(food.id);
    const patient = await createPatient();
    await api().delete(`/api/recipes/${recipe.id}`);
    const converted = convert(admin, { patientPlans: [{ id: 'legacy-fictional-plan', name: 'Plan anterior', patientId: patient.id,
        weekPlan: { monday: { lunch: recipe.id } } }] });
    assert.equal(converted.tables.patient_plan_meals.length, 1);
    assert.equal(converted.tables.patient_plan_meals[0].recipe_id, recipe.id);
});

test('exported common dependency does not reveal the original private recipe ID', async () => {
    const source = sessionFor();
    const food = await createIngredient({}, source);
    db.prepare('UPDATE ingredients SET org_id = NULL WHERE id = ?').run(food.id);
    const original = await createRecipe(food.id, {}, source);
    publishRecipeCatalog(db, { version: 1, sourceOrgId: source.orgId, recipeIds: [original.id] }, { apply: true });
    const id = catalogId(original.id);
    db.prepare('INSERT INTO day_templates (id, org_id, name, meals, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run('export-fictional-day', admin.orgId, 'Día ficticio', JSON.stringify({ lunch: id }), '2026-11-02', '2026-11-02');
    const result = await api().get('/api/backup/export');
    assert.equal(result.status, 200);
    const exported = result.body.tables.recipes.find(r => r.id === id);
    assert.ok(exported);
    assert.equal(exported.source_recipe_id, null);
    assert.ok(!JSON.stringify(result.body).includes(original.id));
    assert.equal(db.prepare('SELECT source_recipe_id FROM recipes WHERE id = ?').get(id).source_recipe_id, original.id, 'redact export only');
});

test('copy uses the category ID even when its name differs, and audits copiedFrom', async () => {
    const food = await createIngredient();
    const recipe = await createRecipe(food.id, { category: 'dinner' });
    db.prepare('UPDATE categories SET name = ? WHERE id = ?').run('cena-visible', 'dinner');
    try {
        const copied = await api().post(`/api/recipes/${recipe.id}/copy`);
        assert.equal(copied.status, 201, copied.body.error);
        assert.equal(db.prepare('SELECT category_id FROM recipes WHERE id = ?').get(copied.body.data.id).category_id, 'dinner');
        const log = db.prepare("SELECT changes FROM audit_log WHERE entity = 'recipe' AND entity_id = ? AND action = 'create'").get(copied.body.data.id);
        assert.deepEqual(JSON.parse(log.changes).copiedFrom, [null, recipe.id]);
    } finally { db.prepare('UPDATE categories SET name = ? WHERE id = ?').run('dinner', 'dinner'); }
});

test('copy reports an unavailable or missing food as 409 without creating a partial copy', async () => {
    const food = await createIngredient();
    const recipe = await createRecipe(food.id);
    const before = db.prepare('SELECT COUNT(*) AS n FROM recipes').get().n;
    await api().delete(`/api/ingredients/${food.id}`);
    const inactive = await api().post(`/api/recipes/${recipe.id}/copy`);
    assert.equal(inactive.status, 409);
    assert.match(inactive.body.error, /alimentos.*disponibles/);
    const row = db.prepare('SELECT * FROM ingredients WHERE id = ?').get(food.id);
    // Only an in-memory fictional fixture is corrupted, to exercise missing-row validation.
    db.pragma('foreign_keys = OFF');
    db.prepare('DELETE FROM ingredients WHERE id = ?').run(food.id);
    try {
        assert.equal((await api().post(`/api/recipes/${recipe.id}/copy`)).status, 409);
    } finally {
        const keys = Object.keys(row);
        db.prepare(`INSERT INTO ingredients (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map(k => row[k]));
        db.pragma('foreign_keys = ON');
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM recipes').get().n, before);
});

test('bootstrap keeps foods of visible recipes, even deactivated, and never foreign ones', async () => {
    const owner = sessionFor();
    const food = await createIngredient({}, owner);
    const original = await createRecipe(food.id, {}, owner);
    db.prepare('UPDATE ingredients SET org_id = NULL WHERE id = ?').run(food.id);
    publishRecipeCatalog(db, { version: 1, sourceOrgId: owner.orgId, recipeIds: [original.id] }, { apply: true });
    const inLibrary = async (id) => (await api().get('/api/bootstrap')).body.data.ingredients.some(i => i.id === id);
    assert.ok(await inLibrary(food.id));
    db.prepare('UPDATE ingredients SET org_id = ? WHERE id = ?').run(owner.orgId, food.id);
    assert.ok(!(await inLibrary(food.id)), 'a food of another consultorio never reaches this one');
});

test('bootstrap keeps a deactivated food of an active recipe: its kcal and allergens still count', async () => {
    const food = await createIngredient();
    await createRecipe(food.id);
    await api().delete(`/api/ingredients/${food.id}`);
    assert.ok((await api().get('/api/bootstrap')).body.data.ingredients.some(i => i.id === food.id));
});

test('bootstrap keeps the catalog food of a deactivated recipe that a plan can still show', async () => {
    const food = await createIngredient();
    db.prepare("UPDATE ingredients SET org_id = NULL, source = 'usda_sr_legacy' WHERE id = ?").run(food.id);
    const recipe = await createRecipe(food.id);
    await api().delete(`/api/recipes/${recipe.id}`);
    assert.ok((await api().get('/api/bootstrap')).body.data.ingredients.some(i => i.id === food.id));
});

test('reception can read recipes but the server denies copying', async () => {
    const food = await createIngredient();
    const recipe = await createRecipe(food.id);
    const reception = sessionFor('recepcion', admin.orgId);
    assert.equal((await api(reception).get(`/api/recipes/${recipe.id}`)).status, 200);
    assert.equal((await api(reception).post(`/api/recipes/${recipe.id}/copy`)).status, 403);
});
