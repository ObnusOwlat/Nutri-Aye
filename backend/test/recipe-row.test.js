// Fila del recetario (08/11): textos de cada columna. Puro: sin pantalla. Datos ficticios.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { foodsLine, kcalText, macrosText } = require('../../frontend/public/js/recipe-row');

test('alimentos: cuenta, base común y hasta 4 nombres cortados en la coma', () => {
    assert.equal(foodsLine({ count: 3, isCatalog: false, names: ['Pollo, pechuga', 'Arroz blanco', 'Espinaca'] }),
        '3 alimentos · Pollo, Arroz blanco, Espinaca');
    assert.equal(foodsLine({ count: 1, isCatalog: false, names: ['Manzana'] }), '1 alimento · Manzana');
    assert.equal(foodsLine({ count: 6, isCatalog: true, names: ['A', 'B', 'C', 'D', 'E', 'F'] }),
        'Base común · 6 alimentos · A, B, C, D…');
});

test('alimentos: sin ingredientes, solo la cuenta', () => {
    assert.equal(foodsLine({ count: 0, isCatalog: false, names: [] }), '0 alimentos');
});

test('kcal con separador de miles y sin decimales', () => {
    assert.equal(kcalText(1520.4), '1.520 kcal');
    assert.equal(kcalText(520), '520 kcal');
    assert.equal(kcalText(0), '0 kcal');
    assert.equal(kcalText(undefined), '0 kcal');
});

test('macros: P, C y G redondeados en gramos', () => {
    assert.equal(macrosText({ protein: 25.4, carbs: 40.6, fat: 12 }), 'P 25 · C 41 · G 12 g');
    assert.equal(macrosText(undefined), 'P 0 · C 0 · G 0 g');
});

