// Calorías por paciente: el profesional decide si el portal las muestra.
// Oculto = el servidor no las envía (no solo se esconden en pantalla).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api } = require('./helpers');
const { enabledLogin, portalGet, patientWithWeek, TODAY } = require('./portal-helpers');

const todaysMeal = async (cookie) => {
    const res = await portalGet(`/portal-api/today?date=${TODAY}`, cookie);
    assert.equal(res.status, 200);
    return { meal: res.body.data.meals[0], raw: res.text };
};

test('por defecto el portal muestra las calorías de la receta', async () => {
    const { patient } = await patientWithWeek({ firstName: 'Calorias' });
    const cookie = await enabledLogin(patient.id, 'calorias-si@ejemplo.com');
    const { meal } = await todaysMeal(cookie);
    assert.ok(meal.recipe.kcal > 0, 'con calorías visibles llega el kcal de la receta');
});

test('con las calorías ocultas el servidor no envía ningún kcal al portal', async () => {
    const { patient } = await patientWithWeek({ firstName: 'Ocultas' });
    const put = await api().put(`/api/patients/${patient.id}`).send({ showCalories: false });
    assert.equal(put.status, 200);

    const cookie = await enabledLogin(patient.id, 'calorias-no@ejemplo.com');
    const { meal, raw } = await todaysMeal(cookie);
    assert.equal(meal.recipe.kcal, null);
    assert.doesNotMatch(raw, /"kcal":\d/, 'ningún número de kcal en la respuesta');

    // El profesional sigue viendo el valor de la casilla
    const pro = await api().get(`/api/patients/${patient.id}`);
    assert.equal(pro.body.data.showCalories, false);
});

test('al volver a mostrarlas, el portal recibe otra vez el kcal', async () => {
    const { patient } = await patientWithWeek({ firstName: 'Vuelta', showCalories: false });
    await api().put(`/api/patients/${patient.id}`).send({ showCalories: true });
    const cookie = await enabledLogin(patient.id, 'calorias-vuelta@ejemplo.com');
    const { meal } = await todaysMeal(cookie);
    assert.ok(meal.recipe.kcal > 0);
});
