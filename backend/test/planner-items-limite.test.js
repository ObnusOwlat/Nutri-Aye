// Una semana con items grande entra por el límite de 2 MB de la semana (middleware/body-limits.js), y lo que pasa de
// ese tamaño se rechaza con 413 antes de leerse. La semana máxima (420 elementos, 40 líneas cada uno) pesa unos 1,7 MB.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, createPatient, createRecipe, createIngredient } = require('./helpers');
const { planner } = require('./planner-items-helpers');

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const MEALS = ['breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'snack', 'dinner'];
const long = (n) => 'x'.repeat(64 - String(n).length) + n;   // ids of 64 characters, distinct

// 420 elements (10 per meal), each a recipe with 40 custom lines
function semanaMaxima() {
    const items = [];
    for (const day of DAYS) for (const mealType of MEALS) for (let k = 0; k < 10; k++) {
        const customLines = Array.from({ length: 40 }, (_, j) => ({ ingredientId: long(items.length * 40 + j), grams: 10 }));
        items.push({ day, mealType, kind: 'recipe', recipeId: long(items.length), customLines });
    }
    return { items };
}

test('una semana máxima (420 elementos con 40 líneas) pasa el límite de 2 MB y llega a la validación', async () => {
    const p = await createPatient();
    const pl = await planner(p.id);
    const cuerpo = JSON.stringify(semanaMaxima());
    assert.ok(cuerpo.length > 1_200_000 && cuerpo.length < 2 * 1024 * 1024, `pesa ${cuerpo.length} bytes`);
    const res = await api().put(`/api/planner/${pl.id}`).set('Content-Type', 'application/json').send(cuerpo);
    // Llega a la validación de ids: los ids son inventados, así que responde 400 por ids, no 413 por tamaño
    assert.equal(res.status, 400);
    assert.match(res.body.error, /no está disponible en este consultorio/);
});

test('más de 2 MB se rechaza con 413 antes de leerse', async () => {
    const p = await createPatient();
    const pl = await planner(p.id);
    const res = await api().put(`/api/planner/${pl.id}`).send({ items: [], relleno: 'x'.repeat(2 * 1024 * 1024 + 1024) });
    assert.equal(res.status, 413);
    assert.equal(res.body.code, 'PAYLOAD_TOO_LARGE');
});
