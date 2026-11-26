// Guardar en paciente (R94-04): la semana y el plan creado desde ella se validan de punta a punta con la API real.
// El plan toma los elementos ACTIVOS de la semana del servidor (no una lista del cliente): lo ya guardado se conserva
// aunque su receta se haya desactivado, y nadie agrega un elemento desactivado nuevo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, createIngredient, createPatient, createRecipe, sessionFor } = require('./helpers');
const { planner } = require('./planner-items-helpers');
const { getPlan } = require('../src/repos/plans');

test('semana guardada, receta desactivada después, y el plan creado desde la semana: guarda y conserva el elemento', async () => {
    const p = await createPatient();
    const pl = await planner(p.id);
    const receta = await createRecipe((await createIngredient()).id);
    assert.equal((await api().put(`/api/planner/${pl.id}`).send({ items: [{ day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id }] })).status, 200);
    assert.equal((await api().delete(`/api/recipes/${receta.id}`)).status, 200);
    // Guardar la semana tal cual (ya estaba) y crear el plan desde ella
    assert.equal((await api().put(`/api/planner/${pl.id}`).send({ items: [{ day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id }] })).status, 200);
    const res = await api().post(`/api/patients/${p.id}/plans`).send({ name: 'Plan desde la semana', copyWeekFrom: pl.id });

    assert.equal(res.status, 201);
    const plan = getPlan(p.id, res.body.data.id);
    assert.deepEqual(plan.items.map(i => [i.day, i.mealType, i.recipeId]), [['monday', 'lunch', receta.id]]);
});

test('nadie agrega un elemento desactivado nuevo: un plan con una receta desactivada en la lista responde 400', async () => {
    const p = await createPatient();
    const receta = await createRecipe((await createIngredient()).id);
    assert.equal((await api().delete(`/api/recipes/${receta.id}`)).status, 200);
    const res = await api().post(`/api/patients/${p.id}/plans`).send({ name: 'Plan', items: [{ day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id }] });
    assert.equal(res.status, 400);
});

test('no se puede crear un plan desde la semana de otro consultorio', async () => {
    const otro = sessionFor('admin');
    const pAjena = await createPatient({}, otro);
    const plAjena = (await api(otro).post('/api/planner').send({ patientId: pAjena.id })).body.data;
    const p = await createPatient();
    const res = await api().post(`/api/patients/${p.id}/plans`).send({ name: 'Plan', copyWeekFrom: plAjena.id });
    assert.equal(res.status, 400);
});
