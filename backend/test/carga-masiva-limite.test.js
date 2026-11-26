// S-10: a food load is refused before it is validated (a 17 MB load froze the server).
// Two limits on /api/ingredients/bulk: 5 MB of body (bounds the parse), and 20.000 foods, counted
// before zod runs (zod used to validate every element before checking the max: 1,7 million {} froze it).
// The backup keeps its 20 MB.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api } = require('./helpers');
const { ingredientBulk } = require('../src/validation/catalog');

const oneFood = { name: 'Arroz ficticio', kcalPer100g: 130, category: 'carbs' };
const MB = 1024 * 1024;

// Counts how many times the bulk schema is run on a request (restored after each test)
function countValidations() {
    const original = ingredientBulk.safeParse;
    const state = { calls: 0 };
    ingredientBulk.safeParse = (...args) => { state.calls++; return original.apply(ingredientBulk, args); };
    state.restore = () => { ingredientBulk.safeParse = original; };
    return state;
}

test('una carga de más de 5 MB se rechaza con 413 y un mensaje claro', async () => {
    const res = await api().post('/api/ingredients/bulk').send({ ingredients: [oneFood], relleno: 'x'.repeat(5.5 * MB) });
    assert.equal(res.status, 413);
    assert.equal(res.body.code, 'PAYLOAD_TOO_LARGE');
    assert.match(res.body.error, /5 MB/);
});

test('más de 20.000 alimentos se rechaza sin correr la validación', async () => {
    const counter = countValidations();
    try {
        const res = await api().post('/api/ingredients/bulk').send({ ingredients: Array.from({ length: 20001 }, () => ({})) });
        assert.equal(res.status, 413);
        assert.equal(res.body.code, 'PAYLOAD_TOO_LARGE');
        assert.match(res.body.error, /20\.000/);
        assert.equal(counter.calls, 0, 'la validación no debe correr con más de 20.000 alimentos');
    } finally {
        counter.restore();
    }
});

test('20.000 alimentos válidos entran', async () => {
    const counter = countValidations();
    try {
        const foods = Array.from({ length: 20000 }, (_, i) => ({ ...oneFood, name: `Alimento ficticio ${i}` }));
        const res = await api().post('/api/ingredients/bulk').send({ ingredients: foods });
        assert.equal(res.status, 200);
        assert.equal(res.body.data.count, 20000);
        assert.equal(counter.calls, 1, 'con 20.000 la validación sí corre');
    } finally {
        counter.restore();
    }
});

test('una carga de alimentos normal sigue entrando', async () => {
    const res = await api().post('/api/ingredients/bulk').send({ ingredients: [oneFood, { ...oneFood, name: 'Avena ficticia' }] });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.count, 2);
});

test('el respaldo sigue aceptando hasta 20 MB: una carga de 6 MB no se corta por tamaño', async () => {
    const res = await api().post('/api/backup/import').send({ relleno: 'x'.repeat(6 * MB) });
    assert.notEqual(res.status, 413, 'el respaldo no debe cortarse con el límite de alimentos');
});
