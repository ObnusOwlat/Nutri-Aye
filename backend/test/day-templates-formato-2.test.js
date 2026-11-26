// Plantillas de día en formato 2 (R100, revisión de #100): un día con alimentos sueltos o con varias recetas por comida
// se guarda con sus listas y no pierde nada. Lo que ya existía (una receta por comida) queda igual.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { api, createIngredient, createRecipe, seedNutrients } = require('./helpers');

test('una plantilla de día con alimentos y dos recetas en la comida se guarda con sus listas', async () => {
    seedNutrients();
    const arroz = await createIngredient({ name: 'Arroz día v2' });
    const receta = await createRecipe(arroz.id, { name: 'Arroz v2 día' });
    const meals = {
        version: 2,
        meals: {
            lunch: [
                { kind: 'recipe', recipeId: receta.id, ingredientId: null, grams: null },
                { kind: 'food', recipeId: null, ingredientId: arroz.id, grams: 150 }
            ],
            dinner: [{ kind: 'recipe', recipeId: receta.id, ingredientId: null, grams: null }]
        }
    };
    const created = await api().post('/api/day-templates').send({ name: 'Día con alimentos', meals });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.deepEqual(created.body.data.meals, meals);
    const back = (await api().get('/api/day-templates')).body.data.find(t => t.id === created.body.data.id);
    assert.deepEqual(back.meals, meals, 'al leer vuelve con sus listas');
});

test('una plantilla de día formato 2 con todas las comidas vacías se rechaza', async () => {
    const res = await api().post('/api/day-templates').send({ name: 'Vacío', meals: { version: 2, meals: { lunch: [] } } });
    assert.equal(res.status, 400);
});

test('una plantilla de día formato 2 con una receta que el consultorio no puede usar se rechaza', async () => {
    const res = await api().post('/api/day-templates').send({ name: 'Receta ajena', meals: {
        version: 2, meals: { lunch: [{ kind: 'recipe', recipeId: 'no-existe', ingredientId: null, grams: null }] } } });
    assert.equal(res.status, 400);
});

test('una plantilla de día formato 2 no admite ingredientes propios (la plantilla es del consultorio)', async () => {
    const arroz = await createIngredient({ name: 'Arroz día v2 b' });
    const res = await api().post('/api/day-templates').send({ name: 'Con líneas', meals: {
        version: 2, meals: { lunch: [{ kind: 'recipe', recipeId: 'x', ingredientId: null, grams: null, customLines: [{ ingredientId: arroz.id, grams: 10 }] }] } } });
    assert.equal(res.status, 400);
});

// --- Pantalla: qué guarda un día y cómo se lee una plantilla de día (funciones puras)

const formato = () => {
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/public/js/state/planner-format.js'), 'utf8'), ctx);
    return vm.runInContext('PlannerFormat', ctx);
};
const plano = (x) => JSON.parse(JSON.stringify(x));

test('un día con una receta por comida se guarda en formato 1, como antes', () => {
    const F = formato();
    const lists = { breakfast: [{ kind: 'recipe', recipeId: 'r1', ingredientId: null, grams: null }], lunch: [] };
    assert.deepEqual(plano(F.dayMealsToStore(lists)), { breakfast: 'r1' });
});

test('un día con alimentos o con dos recetas se guarda en formato 2 con sus listas', () => {
    const F = formato();
    const lists = {
        lunch: [{ kind: 'recipe', recipeId: 'r1', ingredientId: null, grams: null, customLines: null, day: 'monday', mealType: 'lunch', id: 'x' },
            { kind: 'food', recipeId: null, ingredientId: 'manzana', grams: 150, customLines: null, day: 'monday', mealType: 'lunch' }],
        dinner: []
    };
    assert.deepEqual(plano(F.dayMealsToStore(lists)), { version: 2, meals: { lunch: [
        { kind: 'recipe', recipeId: 'r1', ingredientId: null, grams: null },
        { kind: 'food', recipeId: null, ingredientId: 'manzana', grams: 150 }] } });
});

test('leer una plantilla de día: formato 1 da una receta por comida; formato 2 da todos sus elementos', () => {
    const F = formato();
    assert.deepEqual(plano(F.elementsOfDayTemplate({ breakfast: 'r1' })).map(e => [e.mealType, e.kind, e.recipeId]), [['breakfast', 'recipe', 'r1']]);
    const v2 = F.elementsOfDayTemplate({ version: 2, meals: { lunch: [
        { kind: 'recipe', recipeId: 'r1', ingredientId: null, grams: null }, { kind: 'food', recipeId: null, ingredientId: 'manzana', grams: 150 }] } });
    assert.deepEqual(plano(v2).map(e => [e.mealType, e.kind, e.recipeId || e.ingredientId]), [['lunch', 'recipe', 'r1'], ['lunch', 'food', 'manzana']]);
});
