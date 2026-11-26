// Alérgenos en una fila de lista (Recetas y Alimentos): hasta 3 chips, «+N» que nombra el resto,
// y en celular se ven todos. Lógica única en allergen-chips.js. Puro. Datos ficticios.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { allergenChips, allergenHint } = require('../../frontend/public/js/allergen-chips');

test('muestra hasta 3 y cuenta el resto', () => {
    assert.deepEqual(allergenChips(['Gluten', 'Lácteos'], 3), { shown: ['Gluten', 'Lácteos'], hidden: [], more: 0 });
    assert.deepEqual(allergenChips(['Gluten', 'Lácteos', 'Huevo', 'Soja', 'Maní'], 3),
        { shown: ['Gluten', 'Lácteos', 'Huevo'], hidden: ['Soja', 'Maní'], more: 2 });
    assert.deepEqual(allergenChips([], 3), { shown: [], hidden: [], more: 0 });
});

test('alérgenos ocultos: se devuelven con su nombre para el «+N»', () => {
    const a = allergenChips(['Gluten', 'Lácteos', 'Huevo', 'Soja', 'Maní']);
    assert.deepEqual(a.hidden, ['Soja', 'Maní']);
    assert.equal(a.more, 2);
});

test('el texto del «+N» dice qué alérgenos no se ven; sin ocultos, vacío', () => {
    assert.equal(allergenHint(['maní', 'soja']), 'También: maní, soja');
    assert.equal(allergenHint(['Soja']), 'También: Soja');
    assert.equal(allergenHint([]), '');
    assert.equal(allergenHint(allergenChips(['Gluten'], 3).hidden), '');
});
