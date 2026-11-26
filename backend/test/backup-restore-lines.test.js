const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, db, sessionFor, createIngredient, createRecipe, createPatient, seedNutrients } = require('./helpers');

test('restoring a recipe replaces edited lines instead of mixing both versions', async () => {
    const owner = sessionFor('admin');
    const rice = await createIngredient({ name: 'Arroz respaldo S02' }, owner);
    const beans = await createIngredient({ name: 'Poroto posterior S02' }, owner);
    const recipe = await createRecipe(rice.id, { name: 'Receta S02' }, owner);
    const before = (await api(owner).get(`/api/recipes/${recipe.id}`)).body.data;
    const backup = (await api(owner).get('/api/backup/export')).body;
    const changed = await api(owner).put(`/api/recipes/${recipe.id}`).send({
        name: 'Receta S02', servings: 1,
        ingredients: [{ ingredientId: beans.id, grams: 400 }]
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    const result = await api(owner).post('/api/backup/import').send(backup);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const after = (await api(owner).get(`/api/recipes/${recipe.id}`)).body.data;
    assert.deepEqual(after.ingredients, before.ingredients);
    assert.deepEqual(after.nutrition, before.nutrition);
});

const { exportBackup, importBackup, checkBackup } = require('../src/backup/serializer');

test('targets, allergen overrides and full nutrients survive a move and a second restore', async () => {
    const owner = sessionFor('admin');
    const food = await createIngredient({ name: 'Alimento S03' }, owner);
    const patient = await createPatient({ firstName: 'Paciente S03' }, owner);
    seedNutrients();
    db.prepare('INSERT INTO ingredient_nutrients VALUES (?, ?, ?)').run(food.id, 1089, 3.5);
    assert.equal((await api(owner).put(`/api/patients/${patient.id}/targets`).send({ energy: 1500 })).status, 200);
    assert.equal((await api(owner).put(`/api/ingredients/${food.id}/allergens`).send({ allergen: 'milk', present: false })).status, 200);
    const backup = exportBackup(owner);
    assert.equal(backup.tables.patient_targets[0].target, 1500);
    assert.equal(backup.tables.ingredient_allergen_overrides[0].present, 0);
    assert.equal(backup.tables.ingredient_nutrients[0].amount, 3.5);
    const fresh = sessionFor('admin');
    const moved = JSON.parse(JSON.stringify(backup), (key, value) =>
        value === food.id || value === patient.id ? `${value}-moved` : value);
    assert.deepEqual(checkBackup(moved), []);
    importBackup(fresh, moved);
    const first = exportBackup(fresh).tables;
    importBackup(fresh, moved);
    assert.deepEqual(exportBackup(fresh).tables, first);
    assert.equal(first.patient_targets[0].patient_id, `${patient.id}-moved`);
    assert.equal(first.ingredient_allergen_overrides[0].org_id, fresh.orgId);
    assert.equal(first.ingredient_nutrients[0].amount, 3.5);
});

test('every replaceable detail table restores exact lines and empty lists, preserving unrelated parents', async () => {
    const owner = sessionFor('admin');
    const food = await createIngredient({}, owner);
    const recipe = await createRecipe(food.id, {}, owner);
    const patient = await createPatient({}, owner);
    const planner = (await api(owner).post('/api/planner').send({ patientId: patient.id })).body.data;
    await api(owner).put(`/api/planner/${planner.id}`).send({ meals: [{ day: 'monday', mealType: 'lunch', recipeId: recipe.id }] });
    db.prepare("INSERT INTO patient_plans (id, patient_id, name, start_date) VALUES ('plan-s02', ?, 'Plan ficticio', '2026-11-04')").run(patient.id);
    db.prepare("INSERT INTO patient_plan_meals (id, patient_plan_id, day_of_week, meal_type, recipe_id) VALUES ('meal-s02', 'plan-s02', 'monday', 'lunch', ?)").run(recipe.id);
    for (const kind of ['invoice', 'quote']) {
        db.prepare(`INSERT INTO billing_${kind}s (id, org_id, ${kind}_number) VALUES (?, ?, ?)`)
            .run(`${kind}-s02`, owner.orgId, `${kind}-001`);
        db.prepare(`INSERT INTO billing_${kind}_items (id, ${kind}_id, description) VALUES (?, ?, 'Antes')`)
            .run(`${kind}-line-s02`, `${kind}-s02`);
    }
    const backup = exportBackup(owner);
    const details = { recipe_ingredients: 'recipe_id', patient_plan_meals: 'patient_plan_id', week_planner_meals: 'planner_id', billing_invoice_items: 'invoice_id', billing_quote_items: 'quote_id' };
    for (const table of Object.keys(details)) {
        db.prepare(`UPDATE ${table} SET id = id || '-edited'`).run();
    }
    importBackup(owner, backup);
    const restored = exportBackup(owner);
    for (const table of Object.keys(details)) assert.deepEqual(restored.tables[table], backup.tables[table], table);
    const later = await createRecipe(food.id, { name: 'Después del respaldo' }, owner);
    const empty = structuredClone(backup);
    for (const table of Object.keys(details)) empty.tables[table] = [];
    importBackup(owner, empty);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM recipe_ingredients WHERE recipe_id = ?').get(recipe.id).n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM recipe_ingredients WHERE recipe_id = ?').get(later.id).n, 1);
});

test('a forged foreign child rolls back detail replacement', async () => {
    const owner = sessionFor('admin');
    const other = sessionFor('admin');
    const food = await createIngredient({}, owner);
    const recipe = await createRecipe(food.id, {}, owner);
    const foreignFood = await createIngredient({}, other);
    const backup = exportBackup(owner);
    const before = structuredClone(backup.tables.recipe_ingredients);
    backup.tables.recipe_ingredients[0].ingredient_id = foreignFood.id;
    assert.throws(() => importBackup(owner, backup), /otro consultorio/);
    assert.deepEqual(exportBackup(owner).tables.recipe_ingredients, before);
});

test('partial detail imports and onlyNew preserve existing siblings', async () => {
    const owner = sessionFor('admin');
    const food = await createIngredient({}, owner);
    const second = await createIngredient({ name: 'Segundo' }, owner);
    const recipe = await createRecipe(food.id, {}, owner);
    const partial = { format: 'nutri-aye-backup', version: 6, tables: {
        recipe_ingredients: [{ id: 'partial-line', recipe_id: recipe.id, ingredient_id: second.id, grams: 50 }]
    } };
    importBackup(owner, partial);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM recipe_ingredients WHERE recipe_id = ?').get(recipe.id).n, 2);
    const backup = exportBackup(owner);
    backup.tables.recipe_ingredients = [];
    importBackup(owner, backup, { onlyNew: true });
    assert.equal(db.prepare('SELECT COUNT(*) n FROM recipe_ingredients WHERE recipe_id = ?').get(recipe.id).n, 2);
});

test('an unknown nutrient rejects the complete import without changing the global catalog', async () => {
    const owner = sessionFor('admin');
    const other = sessionFor('admin');
    const food = await createIngredient({}, owner);
    const backup = exportBackup(owner);
    const before = db.prepare('SELECT * FROM nutrients ORDER BY id').all();
    const otherBefore = (await api(other).get('/api/nutrients')).body;
    backup.tables.ingredients[0].name = 'No debe guardarse';
    backup.tables.nutrients = [{ id: 999777, name: '<b>Inyección ficticia</b>', unit: 'mg' }];
    backup.tables.ingredient_nutrients = [{ ingredient_id: food.id, nutrient_id: 999777, amount: 7.25 }];
    const result = await api(owner).post('/api/backup/import').send(backup);
    assert.equal(result.status, 400);
    assert.match(result.body.error, /Nutriente desconocido/);
    assert.deepEqual(db.prepare('SELECT * FROM nutrients ORDER BY id').all(), before);
    assert.deepEqual((await api(other).get('/api/nutrients')).body, otherBefore);
    assert.notEqual(db.prepare('SELECT name FROM ingredients WHERE id = ?').get(food.id).name, 'No debe guardarse');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM ingredient_nutrients WHERE nutrient_id = 999777').get().n, 0);
});

test('nutrient definitions in a backup never insert or overwrite global rows', async () => {
    const owner = sessionFor('admin');
    seedNutrients();
    const before = db.prepare('SELECT * FROM nutrients ORDER BY id').all();
    const result = await api(owner).post('/api/backup/import').send({
        format: 'nutri-aye-backup', version: 6, tables: { nutrients: [
            { id: 1008, name: 'No sobrescribir', unit: 'otra' },
            { id: 999777, name: 'No insertar', unit: 'mg' }
        ] }
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.data.imported.nutrients, 0);
    assert.deepEqual(db.prepare('SELECT * FROM nutrients ORDER BY id').all(), before);
});
