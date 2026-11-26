// 3b-2c: la lista del portal sale de las listas de la semana del paciente (alimentos sueltos incluidos), no solo de
// una receta por comida.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, createIngredient } = require('./helpers');
const { enabledLogin, portalGet, patientWithWeek, TODAY } = require('./portal-helpers');
const portal = require('../src/repos/portal');

const weekFor = (offset) => portal.addDays(portal.mondayOf(TODAY), offset * 7);

test('un alimento suelto de la semana aparece en la lista del portal con sus gramos', async () => {
    const { patient } = await patientWithWeek();
    const planner = (await api().get(`/api/planner?patientId=${patient.id}`)).body.data[0];
    const manzana = await createIngredient({ name: 'Manzana listas portal' });
    const put = await api().put(`/api/planner/${planner.id}`).send({ items: [
        { day: 'tuesday', mealType: 'breakfast', kind: 'food', ingredientId: manzana.id, grams: 150 }
    ] });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    const cookie = await enabledLogin(patient.id, 'lista-listas-portal@ejemplo.com');

    const res = await portalGet(`/portal-api/shopping?week=${weekFor(0)}`, cookie);
    assert.equal(res.status, 200);
    const items = res.body.data.groups.flatMap(g => g.items);
    const fruta = items.find(i => i.name === 'Manzana listas portal');
    assert.ok(fruta, 'el alimento suelto está en la lista');
    assert.equal(fruta.grams, 150);
});
