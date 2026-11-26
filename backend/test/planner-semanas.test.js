// 3c: cuatro semanas por paciente. El ciclo dice qué semana es cada fecha; copiar una semana guarda la anterior;
// el portal muestra la semana de la fecha.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, api, createPatient, createRecipe, createIngredient, seedNutrients, admin } = require('./helpers');
const {
    enabledLogin, portalGet, TODAY, todayKey, shift, squat, walk
} = require('./portal-helpers');
const patientCycle = require('../src/repos/patient-cycle');

// ---------- la regla de la semana (función pura) ----------

test('sin ciclo, o con una sola semana, todo el ciclo es la semana 1', () => {
    assert.equal(patientCycle.weekOn({ weeks: 1, startDate: '2026-11-01' }, '2026-12-20').week, 1);
    assert.equal(patientCycle.weekOn({ weeks: 4, startDate: null }, '2026-12-20').week, 1);
});

test('dos semanas: cada 7 días cambia, y después de la última vuelve a la 1', () => {
    const cycle = { weeks: 2, startDate: '2026-11-01' };
    assert.deepEqual([...'0123456'].map(d => patientCycle.weekOn(cycle, `2026-11-0${1 + Number(d)}`).week), [1, 1, 1, 1, 1, 1, 1]);
    assert.equal(patientCycle.weekOn(cycle, '2026-11-08').week, 2, 'día 7: semana 2');
    assert.equal(patientCycle.weekOn(cycle, '2026-11-14').week, 2, 'día 13: sigue en la semana 2');
    assert.equal(patientCycle.weekOn(cycle, '2026-11-15').week, 1, 'día 14: vuelve a la 1');
    assert.equal(patientCycle.weekOn(cycle, '2026-11-22').week, 2, 'día 21: semana 2 otra vez');
});

test('cuatro semanas: la semana 4 cubre los días 21 a 27 y el día 28 vuelve a la 1', () => {
    const cycle = { weeks: 4, startDate: '2026-11-01' };
    assert.equal(patientCycle.weekOn(cycle, '2026-11-22').week, 4, 'día 21');
    assert.equal(patientCycle.weekOn(cycle, '2026-11-28').week, 4, 'día 27');
    assert.equal(patientCycle.weekOn(cycle, '2026-11-29').week, 1, 'día 28');
});

test('con la fecha de inicio todavía por venir: semana 1 y se informa el inicio', () => {
    const r = patientCycle.weekOn({ weeks: 2, startDate: '2026-11-10' }, '2026-11-05');
    assert.deepEqual({ week: r.week, startsOn: r.startsOn }, { week: 1, startsOn: '2026-11-10' });
    assert.equal(patientCycle.weekOn({ weeks: 2, startDate: '2026-11-10' }, '2026-11-10').startsOn, null, 'el mismo día ya empieza');
});

// ---------- la API ----------

const weekPlanner = async (patientId, weekNumber) => (await api().post('/api/planner').send({ patientId, weekNumber })).body.data;

test('una semana por número: pedirla otra vez da la misma, y la lista trae su número', async () => {
    const patient = await createPatient({ firstName: 'Semanas' });
    const w1 = await weekPlanner(patient.id, 1);
    const w2 = await weekPlanner(patient.id, 2);
    assert.notEqual(w1.id, w2.id);
    assert.equal(w2.weekNumber, 2);
    assert.equal((await weekPlanner(patient.id, 2)).id, w2.id, 'no crea una segunda semana 2');
    const list = (await api().get(`/api/planner?patientId=${patient.id}`)).body.data;
    assert.deepEqual(list.map(p => p.weekNumber).sort(), [1, 2]);
});

test('el ciclo: se lee, se cambia, rechaza 5 semanas y "empezar hoy" pone la fecha del consultorio', async () => {
    const patient = await createPatient({ firstName: 'Ciclo' });
    assert.deepEqual((await api().get(`/api/patients/${patient.id}/cycle`)).body.data, { weeks: 1, startDate: null });
    const ok = await api().put(`/api/patients/${patient.id}/cycle`).send({ weeks: 2, startDate: '2026-11-01' });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body.data, { weeks: 2, startDate: '2026-11-01' });
    assert.equal((await api().put(`/api/patients/${patient.id}/cycle`).send({ weeks: 5 })).status, 400);
    const restarted = await api().put(`/api/patients/${patient.id}/cycle`).send({ weeks: 3, restart: true });
    assert.deepEqual(restarted.body.data, { weeks: 3, startDate: TODAY });
    const changes = db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE entity = 'patient_cycle' AND entity_id = ?").get(patient.id);
    assert.equal(changes.n, 2, 'cada cambio queda en la bitácora');
});

test('copiar una semana: la semana destino recibe sus comidas y su actividad con ids nuevos; lo que tenía queda como versión', async () => {
    seedNutrients();
    const food = await createIngredient({ name: `Manzana semana ${Math.random()}` });
    const rice = await createRecipe(food.id, { name: 'Arroz de la semana uno' });
    const soup = await createRecipe(food.id, { name: 'Sopa de la semana dos' });
    const patient = await createPatient({ firstName: 'Copia' });
    const w1 = await weekPlanner(patient.id, 1);
    const w2 = await weekPlanner(patient.id, 2);
    await api().put(`/api/planner/${w1.id}`).send({
        items: [
            { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: rice.id },
            { day: 'monday', mealType: 'lunch', kind: 'food', ingredientId: food.id, grams: 150 }
        ],
        activityPlan: { monday: [squat] }
    });
    await api().put(`/api/planner/${w2.id}`).send({ items: [{ day: 'friday', mealType: 'dinner', kind: 'recipe', recipeId: soup.id }] });

    // Primera copia: la semana 2 está con su sopa y se reemplaza; guarda la versión
    const copied = await api().post(`/api/planner/${w1.id}/copy`).send({ toWeek: 2 });
    assert.equal(copied.status, 200);
    assert.equal(copied.body.data.id, w2.id, 'copia dentro de la semana 2 existente');
    assert.deepEqual(copied.body.data.items.map(i => [i.day, i.mealType, i.kind]), [['monday', 'lunch', 'recipe'], ['monday', 'lunch', 'food']]);
    assert.notEqual(copied.body.data.activityPlan.monday[0].id, squat.id, 'el ejercicio tiene id nuevo');
    assert.equal(copied.body.data.activityPlan.monday[0].name, squat.name);
    const versions = db.prepare('SELECT reason, snapshot FROM week_versions WHERE planner_id = ?').all(w2.id);
    assert.equal(versions.length, 1, 'la semana 2 anterior queda guardada');
    assert.equal(JSON.parse(versions[0].snapshot).items.length, 1, 'con su sopa');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM week_planner_items WHERE planner_id = ? AND deactivated_at IS NULL').get(w2.id).n, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM week_planner_items WHERE planner_id = ? AND deactivated_at IS NOT NULL').get(w2.id).n, 1, 'la sopa se desactiva, no se borra');

    assert.equal((await api().post(`/api/planner/${w1.id}/copy`).send({ toWeek: 1 })).status, 400, 'no se copia a la misma semana');
    assert.equal((await api().post(`/api/planner/${w1.id}/copy`).send({ toWeek: 9 })).status, 400);
    assert.equal((await api(admin).post('/api/planner/no-existe/copy').send({ toWeek: 3 })).status, 404);
});

// ---------- el portal lee la semana de la fecha ----------

test('el portal muestra la comida de la semana que toca hoy, y dice cuándo empieza un ciclo que aún no empezó', async () => {
    seedNutrients();
    const food = await createIngredient({ name: `Lenteja portal ${Math.random()}` });
    const one = await createRecipe(food.id, { name: 'Semana uno del portal' });
    const two = await createRecipe(food.id, { name: 'Semana dos del portal' });
    const patient = await createPatient({ firstName: 'Portal' });
    const w1 = await weekPlanner(patient.id, 1);
    const w2 = await weekPlanner(patient.id, 2);
    await api().put(`/api/planner/${w1.id}`).send({ meals: [{ day: todayKey, mealType: 'lunch', recipeId: one.id }] });
    await api().put(`/api/planner/${w2.id}`).send({ meals: [{ day: todayKey, mealType: 'lunch', recipeId: two.id }] });
    const cookie = await enabledLogin(patient.id, 'semanas-portal@ejemplo.com');

    // Ciclo de dos semanas que empezó hace 7 días: hoy es la semana 2
    await api().put(`/api/patients/${patient.id}/cycle`).send({ weeks: 2, startDate: shift(-7) });
    let day = (await portalGet(`/portal-api/today?date=${TODAY}`, cookie)).body.data;
    assert.equal(day.meals[0].recipe.name, 'Semana dos del portal');
    assert.deepEqual(day.cycle, { week: 2, weeks: 2, startsOn: null });

    // Ciclo que empieza dentro de 3 días: la semana 1 con el aviso del inicio
    await api().put(`/api/patients/${patient.id}/cycle`).send({ weeks: 2, startDate: shift(3) });
    day = (await portalGet(`/portal-api/today?date=${TODAY}`, cookie)).body.data;
    assert.equal(day.meals[0].recipe.name, 'Semana uno del portal');
    assert.equal(day.cycle.startsOn, shift(3));

    // Sin ciclo (como antes de 3c): la semana 1 y ninguna marca de inicio
    await api().put(`/api/patients/${patient.id}/cycle`).send({ weeks: 1, startDate: null });
    day = (await portalGet(`/portal-api/today?date=${TODAY}`, cookie)).body.data;
    assert.equal(day.meals[0].recipe.name, 'Semana uno del portal');
    assert.equal(day.cycle.week, 1);
});

test('una semana sin planificador: el portal no muestra comidas de otra semana', async () => {
    seedNutrients();
    const food = await createIngredient({ name: `Zapallo portal ${Math.random()}` });
    const one = await createRecipe(food.id, { name: 'Solo la semana uno' });
    const patient = await createPatient({ firstName: 'Vacia' });
    const w1 = await weekPlanner(patient.id, 1);
    await api().put(`/api/planner/${w1.id}`).send({ meals: [{ day: todayKey, mealType: 'lunch', recipeId: one.id }], activityPlan: { [todayKey]: [walk] } });
    const cookie = await enabledLogin(patient.id, 'semana-vacia@ejemplo.com');
    await api().put(`/api/patients/${patient.id}/cycle`).send({ weeks: 2, startDate: shift(-7) });
    const day = (await portalGet(`/portal-api/today?date=${TODAY}`, cookie)).body.data;
    assert.deepEqual(day.meals, [], 'la semana 2 todavía no existe: no hay comidas');
    assert.deepEqual(day.exercises, [], 'ni ejercicios');
});
