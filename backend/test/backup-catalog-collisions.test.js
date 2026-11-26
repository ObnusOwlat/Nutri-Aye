const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, db, sessionFor, createIngredient, seedNutrients } = require('./helpers');
const backup = tables => ({ format: 'nutri-aye-backup', version: 7, tables });

test('S-04: household portion survives catalog and foreign integer ID collisions; repeat is stable', async () => {
    for (const catalog of [true, false]) {
        const other = sessionFor();
        const occupiedFood = await createIngredient({}, other);
        if (catalog) db.prepare('UPDATE ingredients SET org_id = NULL WHERE id = ?').run(occupiedFood.id);
        const occupiedId = Number(db.prepare(`INSERT INTO ingredient_portions
            (ingredient_id, amount, unit, gram_weight) VALUES (?, 1, 'cup', 80)`).run(occupiedFood.id).lastInsertRowid);
        const food = await createIngredient();
        const snapshot = backup({ ingredient_portions: [{ id: occupiedId, ingredient_id: food.id,
            amount: 1, unit: 'cup', modifier: 'Ficticia', gram_weight: 125, sequence: 1 }] });
        for (let i = 0; i < 2; i++) {
            const result = await api().post('/api/backup/import').send(snapshot);
            assert.equal(result.status, 200, JSON.stringify(result.body));
            const exported = (await api().get('/api/backup/export')).body;
            const portions = exported.tables.ingredient_portions.filter(p => p.ingredient_id === food.id);
            assert.equal(portions.length, 1);
            assert.notEqual(portions[0].id, occupiedId);
            assert.equal(portions[0].gram_weight, 125);
        }
        const untouched = db.prepare('SELECT * FROM ingredient_portions WHERE id = ?').get(occupiedId);
        assert.equal(untouched.ingredient_id, occupiedFood.id);
        assert.equal(untouched.gram_weight, 80);
    }
});


test('S-11: missing common food restores privately for A and B with references and stable repeats', async () => {
    seedNutrients();
    const sourceId = 'fictional-missing-common-food';
    const recipeId = 'fictional-missing-common-recipe';
    const base = {
        ingredients: [{ id: sourceId, org_id: null, name: 'Común ficticio', category_id: 'lunch', kcal_per_100g: 150 }],
        recipes: [{ id: recipeId, org_id: null, name: 'Receta ficticia', category_id: 'lunch' }],
        recipe_ingredients: [{ id: 'fictional-common-line', recipe_id: recipeId, ingredient_id: sourceId, grams: 100 }],
        ingredient_portions: [{ id: 91000, ingredient_id: sourceId, amount: 1, unit: 'cup', gram_weight: 125 }],
        ingredient_nutrients: [{ ingredient_id: sourceId, nutrient_id: 1008, amount: 150 }],
        ingredient_allergen_overrides: [{ org_id: 'fictional-source', ingredient_id: sourceId, allergen: 'milk', present: 1, updated_at: '2026-11-08' }]
    };
    const copiedIds = [];
    for (const session of [sessionFor(), sessionFor()]) {
        const payload = backup({ ...base,
            patients: [{ id: `patient-${session.orgId}`, first_name: 'Ficticio', last_name: 'Prueba' }],
            week_planner: [{ id: `planner-${session.orgId}`, patient_id: `patient-${session.orgId}` }],
            week_planner_items: [{ id: `item-${session.orgId}`, planner_id: `planner-${session.orgId}`,
                day: 'monday', meal_type: 'lunch', kind: 'food', position: 0, created_at: '2026-11-08', ingredient_id: sourceId, grams: 100 },
                { id: `custom-${session.orgId}`, planner_id: `planner-${session.orgId}`, day: 'tuesday', meal_type: 'lunch',
                    position: 0, kind: 'recipe', recipe_id: recipeId, custom_lines: JSON.stringify([{ ingredientId: sourceId, grams: 70 }]) }],
            day_templates: [{ id: `day-${session.orgId}`, name: 'Día ficticio', created_at: '2026-11-08', updated_at: '2026-11-08',
                meals: JSON.stringify({ lunch: [{ ingredientId: sourceId, recipeId }] }) }],
            diet_templates: [{ id: `week-${session.orgId}`, name: 'Semana ficticia', created_at: '2026-11-08', updated_at: '2026-11-08',
                week_plan: JSON.stringify({ version: 2, days: { monday: { lunch: [{ ingredientId: sourceId }] } } }) }]
        });
        for (const version of [4, 5, 6, 7]) {
            const result = await api(session).post('/api/backup/import').send({ ...payload, version });
            assert.equal(result.status, 200, JSON.stringify(result.body));
            const tables = (await api(session).get('/api/backup/export')).body.tables;
            assert.equal(tables.ingredients.length, 1);
            const food = tables.ingredients[0];
            assert.notEqual(food.id, sourceId);
            assert.equal(food.org_id, session.orgId);
            assert.equal(food.kcal_per_100g, 150);
            assert.equal(tables.recipe_ingredients[0].ingredient_id, food.id);
            assert.equal(tables.week_planner_items.find(i => i.kind === 'food').ingredient_id, food.id);
            assert.equal(JSON.parse(tables.week_planner_items.find(i => i.custom_lines).custom_lines)[0].ingredientId, food.id);
            assert.equal(JSON.parse(tables.day_templates[0].meals).lunch[0].ingredientId, food.id);
            assert.equal(JSON.parse(tables.diet_templates[0].week_plan).days.monday.lunch[0].ingredientId, food.id);
            assert.equal(tables.ingredient_portions.length, 1);
            assert.equal(tables.ingredient_portions[0].ingredient_id, food.id);
            assert.equal(tables.ingredient_nutrients[0].ingredient_id, food.id);
            assert.equal(tables.ingredient_allergen_overrides[0].ingredient_id, food.id);
        }
        copiedIds.push((await api(session).get('/api/backup/export')).body.tables.ingredients[0].id);
    }
    assert.notEqual(copiedIds[0], copiedIds[1]);
    assert.equal(db.prepare('SELECT id FROM ingredients WHERE id = ?').get(sourceId), undefined);
});


test('existing catalog remains immutable and forged common marker cannot take foreign private food', async () => {
    const other = sessionFor();
    const foreign = await createIngredient({}, other);
    const attack = backup({ ingredients: [{ id: foreign.id, org_id: null, name: 'Ataque ficticio', category_id: 'lunch' }] });
    assert.equal((await api().post('/api/backup/import').send(attack)).status, 400);
    assert.equal(db.prepare('SELECT name FROM ingredients WHERE id = ?').get(foreign.id).name, foreign.name);
    db.prepare('UPDATE ingredients SET org_id = NULL WHERE id = ?').run(foreign.id);
    assert.equal((await api().post('/api/backup/import').send(attack)).status, 200);
    assert.equal(db.prepare('SELECT name FROM ingredients WHERE id = ?').get(foreign.id).name, foreign.name);
});

test('S-04 does not allow a portion to reference a foreign private parent', async () => {
    const other = sessionFor();
    const foreign = await createIngredient({}, other);
    const result = await api().post('/api/backup/import').send(backup({ ingredient_portions: [
        { id: 800000, ingredient_id: foreign.id, gram_weight: 90 }
    ] }));
    assert.equal(result.status, 400);
    assert.equal(db.prepare('SELECT id FROM ingredient_portions WHERE id = 800000').get(), undefined);
});
