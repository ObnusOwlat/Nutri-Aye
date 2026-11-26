// Totales de una comida (3b-2a): función pura. Una comida es una lista de elementos: una receta (su nutrición, o sus
// ingredientes propios si el paciente los cambió) o un alimento con gramos. La colina sale del contrato (O-04):
// nunca estuvo en un alimento ni en el servidor, así que nunca sumó nada.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const load = () => {
    const sandbox = vm.createContext({});
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/public/js/state/meal-totals.js'), 'utf8'), sandbox);
    return vm.runInContext('MealTotals', sandbox);
};
const plano = (x) => JSON.parse(JSON.stringify(x));

const arroz = { kcalPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3, fiberPer100g: 0.4 };
const manzana = { kcalPer100g: 52, proteinPer100g: 0.3, carbsPer100g: 14, fatPer100g: 0.2, fiberPer100g: 2.4 };
const lookups = {
    recipe: (id) => (id === 'ensalada' ? { nutrition: { calories: 200, protein: 10, carbs: 30, fat: 5 } } : null),
    food: (id) => ({ arroz, manzana }[id] || null)
};

test('una manzana de 150 g suma kcal y macros por gramos, y no tiene colina', () => {
    const MT = load();
    const total = plano(MT.totalOf([{ kind: 'food', ingredientId: 'manzana', grams: 150 }], lookups));
    assert.equal(total.calories, 78);
    assert.ok(Math.abs(total.fiber - 3.6) < 1e-9);
    assert.equal('choline' in total, false, 'la colina sale del contrato');
});

test('una receta suma su nutrición; con ingredientes propios, suma esas líneas y no la receta', () => {
    const MT = load();
    assert.equal(MT.totalOf([{ kind: 'recipe', recipeId: 'ensalada' }], lookups).calories, 200);
    const propios = MT.totalOf([{ kind: 'recipe', recipeId: 'ensalada', customLines: [{ ingredientId: 'arroz', grams: 100 }] }], lookups);
    assert.equal(propios.calories, 130);
});

test('un alimento que no existe en la copia suma cero y no rompe el total', () => {
    const MT = load();
    const total = MT.totalOf([{ kind: 'food', ingredientId: 'inexistente', grams: 100 }, { kind: 'recipe', recipeId: 'ensalada' }], lookups);
    assert.equal(total.calories, 200);
});

test('el resumen de la grilla: primer elemento, cuántos más y las kcal de la comida', () => {
    const MT = load();
    const lista = [{ kind: 'recipe', recipeId: 'ensalada' }, { kind: 'food', ingredientId: 'manzana', grams: 150 }];
    const s = plano(MT.summary(lista, lookups, (el) => (el.kind === 'food' ? 'Manzana 150 g' : 'Ensalada')));
    assert.deepEqual(s, { first: 'Ensalada', more: 1, kcal: 278 });
    assert.deepEqual(plano(MT.summary([{ kind: 'recipe', recipeId: 'ensalada' }], lookups, () => 'Ensalada')), { first: 'Ensalada', more: 0, kcal: 200 });
});
