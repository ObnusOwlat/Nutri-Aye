// 3b-2c: el portal muestra la comida entera (receta y alimentos sueltos), no solo la primera receta.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers');
const {
    createPatient, createRecipe, createIngredient, seedNutrients, api, enabledLogin, portalGet, TODAY, todayKey
} = require('./portal-helpers');
const portalMeals = require('../src/repos/portal-meals');
const { dayKeyOf } = require('../src/repos/portal-dates');

// The planner's day keys ('monday'...) for a fixed date: the fixtures below plan that day
const MON = '2000-01-03';
const monKey = dayKeyOf(MON);

// Un alimento con porción casera: 160 g = 1 taza
async function foodWithCup(name) {
    const food = await createIngredient({ name: `${name} ${Math.random()}` });
    db.prepare(`INSERT INTO ingredient_portions (ingredient_id, sequence, amount, unit, modifier, gram_weight)
                VALUES (?, 1, 1, 'cup', NULL, 160)`).run(food.id);
    return food;
}

test('una comida con receta y alimento suelto llega entera; "recipe" sigue siendo su receta', async () => {
    seedNutrients();
    const rice = await createIngredient({ name: `Arroz lista ${Math.random()}` });
    const recipe = await createRecipe(rice.id, { name: 'Arroz de la lista', ingredients: [{ ingredientId: rice.id, grams: 100 }] });
    const oats = await foodWithCup('Avena suelta');
    const patient = await createPatient({ firstName: 'Listas' });
    const plan = (await api().post('/api/planner').send({ patientId: patient.id })).body.data;
    const put = await api().put(`/api/planner/${plan.id}`).send({ items: [
        { day: todayKey, mealType: 'lunch', kind: 'recipe', recipeId: recipe.id },
        { day: todayKey, mealType: 'lunch', kind: 'food', ingredientId: oats.id, grams: 320 },
        { day: todayKey, mealType: 'dinner', kind: 'food', ingredientId: oats.id, grams: 160 }
    ] });
    assert.equal(put.status, 200);
    const cookie = await enabledLogin(patient.id, 'listas@ejemplo.com');

    const meals = (await portalGet(`/portal-api/today?date=${TODAY}`, cookie)).body.data.meals;
    const [lunch, dinner] = meals;
    assert.equal(lunch.mealType, 'lunch');
    assert.deepEqual(lunch.items.map(i => i.kind), ['recipe', 'food']);
    assert.equal(lunch.items[0].name, 'Arroz de la lista');
    assert.match(lunch.items[1].name, /^Avena suelta /, 'el alimento trae su nombre');
    assert.equal(lunch.items[1].grams, 320);
    assert.match(lunch.items[1].measure, /^2 × .+ \(320 g\)$/, 'dos tazas');
    assert.equal(lunch.recipe.name, 'Arroz de la lista', 'recipe sigue siendo la primera receta');

    assert.equal(dinner.mealType, 'dinner');
    assert.equal(dinner.recipe, null, 'una comida solo de alimento no tiene receta');
    assert.deepEqual(dinner.items.map(i => i.kind), ['food']);
});

test('la semana cuenta comidas, no elementos: dos alimentos en una comida son una sola comida pendiente', () => {
    const planner = {
        items: [
            { day: monKey, mealType: 'lunch', kind: 'recipe', recipeId: 'r1' },
            { day: monKey, mealType: 'lunch', kind: 'food', ingredientId: 'f1', grams: 50 },
            { day: monKey, mealType: 'lunch', kind: 'food', ingredientId: 'f2', grams: 60 }
        ]
    };
    const types = portalMeals.plannedMealsOn(planner, MON).map(m => m.mealType);
    assert.equal(types.length, 3, 'los elementos se listan');
    const week = portalMeals.weekMeals(planner, 'sin-paciente', '2000-01-10');
    assert.equal(week.total, 1, 'pero cuenta una comida pendiente');
});

test('un planificador anterior a las listas se lee desde su espejo, una receta por comida', () => {
    const planner = { meals: [{ day: monKey, mealType: 'dinner', recipeId: 'r9' }, { day: monKey, mealType: 'lunch', recipeId: null }] };
    const list = portalMeals.plannedMealsOn(planner, MON);
    assert.deepEqual(list.map(m => [m.mealType, m.kind, m.recipeId]), [['dinner', 'recipe', 'r9']]);
});
