const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, db, admin, sessionFor, seedNutrients, createIngredient, createRecipe, createPatient } = require('./helpers');
const recipes = require('../src/repos/recipes');
const { publishRecipeCatalog, catalogId } = require('../src/lib/publish-recipe-catalog');
const { enabledLogin, portalGet, TODAY, todayKey } = require('./portal-helpers');

async function common(name = 'Compota de manzana') {
    const source = sessionFor();
    const food = await createIngredient({ name: 'Manzana catálogo' }, source);
    db.prepare('UPDATE ingredients SET org_id = NULL, source = ? WHERE id = ?').run('usda_sr_legacy', food.id);
    const original = await createRecipe(food.id, { name }, source);
    const manifest = { version: 1, sourceOrgId: source.orgId, recipeIds: [original.id] };
    publishRecipeCatalog(db, manifest, { apply: true });
    return { source, food, original, id: catalogId(original.id), manifest };
}

test('schema 33 does not seed a new installation', () => {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM recipes WHERE org_id IS NULL').get().n, 0);
    assert.ok(db.prepare('PRAGMA table_info(recipes)').all().some(c => c.name === 'source_recipe_id'));
});

test('explicit publication validates every row before writing, is idempotent and excludes unselected recipes', async () => {
    const owner = sessionFor();
    const food = await createIngredient({}, owner);
    db.prepare('UPDATE ingredients SET org_id = NULL WHERE id = ?').run(food.id);
    const original = await createRecipe(food.id, { notes: 'Nota privada' }, owner);
    const excluded = await createRecipe(food.id, { name: 'Edu no seleccionado' }, owner);
    const manifest = { version: 1, sourceOrgId: owner.orgId, recipeIds: [original.id] };
    assert.equal(publishRecipeCatalog(db, manifest).created, 1);
    assert.equal(db.prepare('SELECT 1 FROM recipes WHERE id = ?').get(catalogId(original.id)), undefined);
    assert.deepEqual(publishRecipeCatalog(db, manifest, { apply: true }), { selected: 1, existing: 0, created: 1, applied: true });
    assert.equal(publishRecipeCatalog(db, manifest, { apply: true }).created, 0);
    assert.equal(db.prepare('SELECT notes FROM recipes WHERE id = ?').get(catalogId(original.id)).notes, '');
    assert.equal(db.prepare('SELECT notes FROM recipes WHERE id = ?').get(original.id).notes, 'Nota privada');
    assert.equal(db.prepare('SELECT 1 FROM recipes WHERE source_recipe_id = ?').get(excluded.id), undefined);
    const privateFood = await createIngredient({}, owner);
    const bad = await createRecipe(privateFood.id, {}, owner);
    const good = await createRecipe(food.id, {}, owner);
    assert.throws(() => publishRecipeCatalog(db, { ...manifest, recipeIds: [good.id, bad.id] }, { apply: true }), /no publicable/);
    assert.equal(db.prepare('SELECT 1 FROM recipes WHERE source_recipe_id = ?').get(good.id), undefined);
    assert.throws(() => publishRecipeCatalog(db, { ...manifest, recipeIds: [original.id, 'missing'] }, { apply: true }), /Falta receta/);
    db.prepare('UPDATE ingredients SET deactivated_at = ? WHERE id = ?').run('2026-01-01', food.id);
    db.prepare('UPDATE recipes SET deactivated_at = ? WHERE id = ?').run('2026-01-01', original.id);
    assert.equal(publishRecipeCatalog(db, manifest, { apply: true }).created, 0, 'published catalog survives an inactive source/food');
});

test('common reads, owner suppression, pagination and isolation between consultorios', async () => {
    const { id, source, original, food } = await common();
    const other = sessionFor();
    const own = await createRecipe(food.id, { name: 'Privada del lector' }, other);
    for (const session of [admin, other]) {
        const detail = await api(session).get(`/api/recipes/${id}`);
        assert.equal(detail.status, 200);
        assert.equal(detail.body.data.isCatalog, true);
        assert.equal(detail.body.data.editable, false);
        const bootstrap = (await api(session).get('/api/bootstrap')).body.data;
        assert.ok(bootstrap.recipes.some(r => r.id === id));
        assert.ok(bootstrap.ingredients.some(i => i.id === food.id), 'USDA food loaded for catalog totals and allergens');
        assert.ok(!(await api(session).get(`/api/recipes/${original.id}`)).body.data);
    }
    const ownerList = (await api(source).get('/api/recipes')).body.data;
    assert.ok(ownerList.some(r => r.id === original.id));
    assert.ok(!ownerList.some(r => r.id === id), 'no duplicate for original owner');
    assert.ok(!recipes.listAll(source).some(r => r.id === id));
    assert.equal((await api().get(`/api/recipes/${own.id}`)).status, 404);
    const page = await api(other).get('/api/recipes?search=Compota&limit=1');
    assert.equal(page.body.data.length, 1);
    assert.ok(page.body.pagination.total >= 1);
});

test('guard blocks changes to headers and lines, deactivation/reactivation, and foreign copies', async () => {
    const { id, source, original, food } = await common('Común protegida');
    const before = db.prepare('SELECT * FROM recipe_ingredients WHERE recipe_id = ?').all(id);
    const header = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id);
    assert.equal((await api().put(`/api/recipes/${id}`).send({ name: 'Ataque', ingredients: [{ ingredientId: food.id, grams: 999 }] })).status, 404);
    assert.equal(recipes.update(admin, id, { ingredients: [{ ingredientId: food.id, grams: 999 }] }), null);
    assert.equal((await api().delete(`/api/recipes/${id}`)).status, 404);
    assert.equal((await api().post(`/api/recipes/${id}/reactivate`)).status, 404);
    assert.deepEqual(db.prepare('SELECT * FROM recipe_ingredients WHERE recipe_id = ?').all(id), before);
    assert.deepEqual(db.prepare('SELECT * FROM recipes WHERE id = ?').get(id), header);
    assert.equal((await api().post(`/api/recipes/${original.id}/copy`)).status, 404);
    const result = await api().post(`/api/recipes/${id}/copy`).send({ org_id: source.orgId });
    assert.equal(result.status, 201);
    const copy = result.body.data;
    assert.notEqual(copy.id, id);
    assert.equal(copy.editable, true);
    assert.equal(copy.isCatalog, false);
    assert.equal(db.prepare('SELECT org_id FROM recipes WHERE id = ?').get(copy.id).org_id, admin.orgId);
    assert.equal((await api(source).get(`/api/recipes/${copy.id}`)).status, 404);
    assert.equal((await api().put(`/api/recipes/${copy.id}`).send({ name: 'Solo mi copia' })).status, 200);
    assert.equal(db.prepare('SELECT name FROM recipes WHERE id = ?').get(id).name, header.name);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE org_id = ? AND entity = 'recipe' AND entity_id = ? AND action = 'create'").get(admin.orgId, copy.id).n, 1);
});

test('catalog works in both plan structures, suggestions, nutrients and patient portal shopping', async () => {
    seedNutrients();
    const { id, food } = await common('Común para portal');
    const patient = await createPatient({ firstName: 'Paciente ficticio' });
    const planner = (await api().post('/api/planner').send({ patientId: patient.id })).body.data;
    const saved = await api().put(`/api/planner/${planner.id}`).send({ meals: [{ day: todayKey, mealType: 'lunch', recipeId: id }] });
    assert.equal(saved.body.skippedMeals, 0);
    assert.equal(saved.body.data.meals[0].recipeId, id);
    const plan = await api().post(`/api/patients/${patient.id}/plans`).send({ name: 'Plan ficticio', weekPlan: { monday: { lunch: id } } });
    assert.equal(plan.status, 201, plan.body.error);
    assert.equal(plan.body.data.weekPlan.monday.lunch, id);
    const analysis = await api().post('/api/nutrition/analyze').send({ recipeIds: [id] });
    assert.deepEqual(analysis.body.skipped, []);
    assert.ok(analysis.body.data.recipes[id]);
    const suggestions = await api().get(`/api/patients/${patient.id}/recipe-suggestions?limit=100`);
    assert.ok(suggestions.body.data.some(r => r.recipeId === id));
    const cookie = await enabledLogin(patient.id, 'ficticio-catalogo@ejemplo.com');
    const day = await portalGet(`/portal-api/today?date=${TODAY}`, cookie);
    assert.ok(day.body.data.meals.some(m => m.recipe.name === 'Común para portal'));
    assert.ok(!JSON.stringify(day.body).includes('source_recipe_id'));
    const shopping = await portalGet('/portal-api/shopping', cookie);
    assert.ok(shopping.body.data.groups.flatMap(g => g.items).some(i => i.name === food.name));
});
