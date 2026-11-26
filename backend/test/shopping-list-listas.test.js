// 3b-2c: la lista de compras (compartida por la hoja impresa y el portal) suma las listas de la semana: alimentos
// sueltos, varias recetas por comida y los ingredientes propios de la paciente. El formato de una receta por comida
// sigue dando lo mismo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ShoppingList = require('../../frontend/public/js/shopping-list.js');

const DAYS = ['monday', 'tuesday'];
const MEALS = ['breakfast', 'lunch'];
const recetas = [
    { id: 'ens', name: 'Ensalada', ingredients: [{ ingredientId: 'pollo', ingredientName: 'Pollo', grams: 100 }, { ingredientId: 'lechuga', grams: 50 }] },
    { id: 'sopa', name: 'Sopa', ingredients: [{ ingredientId: 'lechuga', grams: 80 }] }
];
const alimentos = [
    { id: 'pollo', name: 'Pollo pechuga', category: 'protein' },
    { id: 'lechuga', name: 'Lechuga', category: 'vegetables' },
    { id: 'manzana', name: 'Manzana', category: 'fruits' }
];
const gramos = (items) => Object.fromEntries(ShoppingList.build({ items, recipes: recetas, ingredients: alimentos, days: DAYS, mealTypes: MEALS })
    .map(t => [t.ingredientId, t.grams]));

test('un alimento suelto de la semana entra en la lista con sus gramos', () => {
    const totals = gramos([{ day: 'monday', mealType: 'breakfast', kind: 'food', ingredientId: 'manzana', grams: 150 }]);
    assert.deepEqual(totals, { manzana: 150 });
});

test('dos recetas en la misma comida suman sus ingredientes; la lechuga de las dos recetas se suma', () => {
    const totals = gramos([
        { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: 'ens', customLines: null },
        { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: 'sopa', customLines: null }
    ]);
    assert.deepEqual(totals, { pollo: 100, lechuga: 130 });
});

test('una receta con ingredientes propios de la paciente suma esos gramos, no los de la receta', () => {
    const totals = gramos([{ day: 'tuesday', mealType: 'lunch', kind: 'recipe', recipeId: 'ens',
        customLines: [{ ingredientId: 'pollo', grams: 150 }] }]);
    assert.deepEqual(totals, { pollo: 150 }, 'la lechuga de la receta no entra: esa paciente la cambió');
});

test('un alimento suelto y una receta con el mismo alimento suman en el mismo renglón', () => {
    const totals = gramos([
        { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: 'ens', customLines: null },
        { day: 'tuesday', mealType: 'breakfast', kind: 'food', ingredientId: 'lechuga', grams: 20 }
    ]);
    assert.deepEqual(totals, { pollo: 100, lechuga: 70 });
});

test('con el formato de una receta por comida (week) el resultado es el de antes', () => {
    const week = { monday: { lunch: 'ens' }, tuesday: { lunch: 'sopa' } };
    const totals = Object.fromEntries(ShoppingList.build({ week, recipes: recetas, ingredients: alimentos, days: DAYS, mealTypes: MEALS })
        .map(t => [t.ingredientId, t.grams]));
    assert.deepEqual(totals, { pollo: 100, lechuga: 130 });
});

test('el grupo de mercado incluye el alimento suelto con su nombre', () => {
    const totals = ShoppingList.build({ items: [{ day: 'monday', mealType: 'breakfast', kind: 'food', ingredientId: 'manzana', grams: 150 }],
        recipes: recetas, ingredients: alimentos, days: DAYS, mealTypes: MEALS });
    const grupos = ShoppingList.groupShopping(totals, {});
    assert.equal(grupos[0].items[0].name, 'Manzana');
    assert.equal(grupos[0].items[0].grams, 150);
});

test('weekItems: con listas da las listas en orden de día y comida; sin listas, la semana de una receta por comida', () => {
    const { weekItems } = ShoppingList;
    const desordenadas = [
        { day: 'tuesday', mealType: 'lunch', kind: 'recipe', recipeId: 'sopa', customLines: null },
        { day: 'monday', mealType: 'breakfast', kind: 'food', ingredientId: 'manzana', grams: 150 }
    ];
    const lista = weekItems({ items: desordenadas, week: { monday: { lunch: 'ens' } }, days: DAYS, mealTypes: MEALS });
    assert.deepEqual(lista.map(i => [i.day, i.mealType]), [['monday', 'breakfast'], ['tuesday', 'lunch']]);
    const vieja = weekItems({ items: [], week: { monday: { lunch: 'ens' } }, days: DAYS, mealTypes: MEALS });
    assert.deepEqual(vieja.map(i => [i.day, i.mealType, i.recipeId]), [['monday', 'lunch', 'ens']]);
});
