// R94-07: GET /api/planner sin patientId no repite en cada semana los alimentos y recetas de las demás:
// cada semana trae solo los valores de lo que ella usa.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, createIngredient, createPatient, createRecipe } = require('./helpers');
const { planner } = require('./planner-items-helpers');

async function semanaCon(nombre, kcal) {
    const p = await createPatient({ firstName: nombre });
    const pl = await planner(p.id);
    const suelto = await createIngredient({ name: `Suelto ${nombre}`, kcalPer100g: kcal });
    const receta = await createRecipe((await createIngredient({ name: `Base ${nombre}`, kcalPer100g: kcal })).id, { name: `Receta ${nombre}` });
    await api().put(`/api/planner/${pl.id}`).send({ items: [
        { day: 'monday', mealType: 'lunch', kind: 'food', ingredientId: suelto.id, grams: 50 },
        { day: 'monday', mealType: 'dinner', kind: 'recipe', recipeId: receta.id }
    ] });
    return { plannerId: pl.id, patientId: p.id, suelto: suelto.id, receta: receta.id };
}

test('sin patientId, cada semana trae solo sus alimentos y recetas', async () => {
    const a = await semanaCon('Ana', 100);
    const b = await semanaCon('Berta', 200);
    const lista = (await api().get('/api/planner')).body.data;
    const sa = lista.find(s => s.id === a.plannerId);
    const sb = lista.find(s => s.id === b.plannerId);
    assert.deepEqual(Object.keys(sa.foods), [a.suelto]);
    assert.deepEqual(Object.keys(sa.recipes), [a.receta]);
    assert.deepEqual(Object.keys(sb.foods), [b.suelto]);
    assert.deepEqual(Object.keys(sb.recipes), [b.receta]);
    assert.ok(!(b.suelto in sa.foods) && !(b.receta in sa.recipes), 'lo de otra paciente no se repite');
});

test('con patientId trae lo mismo que antes, y los valores son los de siempre', async () => {
    const a = await semanaCon('Carla', 120);
    await semanaCon('Dora', 300);
    const sola = (await api().get(`/api/planner?patientId=${a.patientId}`)).body.data;
    assert.equal(sola.length, 1);
    assert.deepEqual(Object.keys(sola[0].foods), [a.suelto]);
    assert.equal(sola[0].foods[a.suelto].kcalPer100g, 120);
    assert.equal(sola[0].recipes[a.receta].calories > 0, true);
    const deLista = (await api().get('/api/planner')).body.data.find(s => s.id === a.plannerId);
    assert.deepEqual(deLista.foods, sola[0].foods);
    assert.deepEqual(deLista.recipes, sola[0].recipes);
});
