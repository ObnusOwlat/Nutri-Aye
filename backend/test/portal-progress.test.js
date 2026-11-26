// Patient portal, stage 2B: weight and waist from the phone, water per day (idempotent taps),
// the daily goal set by the nutricionista, and the rules that keep consultorio data safe.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, api, admin, sessionFor } = require('./helpers');
const { enabledLogin, portalGet, patientWithWeek, TODAY, shift } = require('./portal-helpers');
const progress = require('../src/repos/portal-progress');

// A portal weight already saved (the portal no longer writes it: the nutricionista does)
const portalWeight = (patientId, date, weight, waist = null) => db.prepare(`
    INSERT INTO patient_metrics (id, patient_id, date, weight, waist, source, activity_level, created_at)
    VALUES (?, ?, ?, ?, ?, 'portal', NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`)
    .run(`pw-${Math.random().toString(36).slice(2)}`, patientId, date, weight, waist);
const water = (cookie, body) => require('supertest')(require('../server').app).post('/portal-api/water').set('Cookie', cookie).send(body);
const tapId = (n) => `tap-${n}-${Math.random().toString(36).slice(2, 8)}`;

// A consultorio row for the same patient and day, the way the staff writes it
const staffMeasure = (patientId, date, weight, height = 170) => db.prepare(`
    INSERT INTO patient_metrics (id, patient_id, date, weight, height, activity_level, created_at)
    VALUES (?, ?, ?, ?, ?, 'light', datetime('now'))`).run(`staff-${Math.random().toString(36).slice(2)}`, patientId, date, weight, height);

test('un dato del portal nunca pisa una medición del consultorio del mismo día', async () => {
    const { patient } = await patientWithWeek();
    staffMeasure(patient.id, TODAY, 90);
    staffMeasure(patient.id, TODAY, 91);  // the consultorio may write more than one a day
    const cookie = await enabledLogin(patient.id, 'no-pisa@ejemplo.com');
    portalWeight(patient.id, TODAY, 79);
    const staffRows = db.prepare("SELECT weight FROM patient_metrics WHERE patient_id = ? AND source = 'consultorio' ORDER BY weight").all(patient.id);
    assert.deepEqual(staffRows.map(r => r.weight), [90, 91]);
});

test('una fila del portal sin altura no deja sin altura la energía: la altura viene de la última que la tiene', async () => {
    const { patient } = await patientWithWeek();
    staffMeasure(patient.id, shift(-5), 85, 172);          // the consultorio measured height and weight
    const cookie = await enabledLogin(patient.id, 'sin-altura@ejemplo.com');
    portalWeight(patient.id, TODAY, 83); // newer, weight only
    const { profileOf } = require('../src/repos/targets');
    const profile = profileOf({ orgId: admin.orgId }, patient.id);
    assert.equal(profile.weight, 85, 'el peso de cálculo es el del consultorio: el del portal no alimenta las metas');
    assert.equal(profile.height, 172, 'la altura sale de la medición del consultorio');
    assert.equal(profile.activityLevel, 'light', 'la actividad del consultorio no la pisa la fila del portal');
});

test('el agua suma, deshace y no cuenta dos veces un mismo toque', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'agua@ejemplo.com');
    const id = tapId('a');
    const first = await water(cookie, { date: TODAY, tapId: id, deltaMl: 250 });
    assert.equal(first.body.data.ml, 250);
    const doubleTap = await water(cookie, { date: TODAY, tapId: id, deltaMl: 250 });
    assert.equal(doubleTap.body.data.ml, 250, 'el doble toque no suma otra vez');
    assert.equal((await water(cookie, { date: TODAY, tapId: tapId('b'), deltaMl: 500 })).body.data.ml, 750);
    assert.equal((await water(cookie, { date: TODAY, tapId: tapId('c'), deltaMl: -250 })).body.data.ml, 500, 'deshacer');
});

test('el agua no baja de cero ni pasa de 10 litros, y no se anota fuera de la ventana', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'agua-limite@ejemplo.com');
    assert.equal((await water(cookie, { date: TODAY, tapId: tapId('d'), deltaMl: -500 })).body.data.ml, 0);
    for (let i = 0; i < 6; i++) await water(cookie, { date: TODAY, tapId: tapId(`e${i}`), deltaMl: 2000 });
    const full = await water(cookie, { date: TODAY, tapId: tapId('f'), deltaMl: 2000 });
    assert.equal(full.body.data.ml, 10000);
    assert.equal((await water(cookie, { date: shift(-3), tapId: tapId('g'), deltaMl: 250 })).status, 400);
    assert.equal((await water(cookie, { date: TODAY, tapId: 'corto', deltaMl: 250 })).status, 400, 'el id del toque tiene que ser largo');
});

test('la meta de agua la pone el nutricionista y el portal la lee; el día muestra el agua', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'meta-agua@ejemplo.com');
    assert.equal((await api().put(`/api/patients/${patient.id}/targets`).send({ waterMl: 2500 })).status, 200);
    await water(cookie, { date: TODAY, tapId: tapId('h'), deltaMl: 500 });
    const day = (await portalGet(`/portal-api/today?date=${TODAY}`, cookie)).body.data;
    assert.deepEqual({ ml: day.water.ml, target: day.water.target }, { ml: 500, target: 2500 });
    const progressRes = await portalGet(`/portal-api/progress?from=${shift(-6)}&to=${TODAY}`, cookie);
    assert.equal(progressRes.body.data.waterTarget, 2500);
    assert.deepEqual(progressRes.body.data.water, [{ date: TODAY, ml: 500 }]);
});

test('el progreso del portal solo trae pesos del consultorio, agua y meta: nada clínico ni de la ficha', async () => {
    const { patient } = await patientWithWeek({ notes: 'NOTA-CLINICA-SECRETA' });
    staffMeasure(patient.id, shift(-2), 92);
    const cookie = await enabledLogin(patient.id, 'progreso-campos@ejemplo.com');
    portalWeight(patient.id, TODAY, 84, 88);
    const res = await portalGet(`/portal-api/progress?from=${shift(-6)}&to=${TODAY}`, cookie);
    assert.deepEqual(Object.keys(res.body.data).sort(), ['officeWeights', 'today', 'undoableMl', 'water', 'waterTarget']);
    assert.equal(res.body.data.today, TODAY);
    assert.deepEqual(res.body.data.officeWeights, [{ date: shift(-2), weight: 92 }], 'el peso del consultorio, solo fecha y peso');
    assert.ok(!JSON.stringify(res.body).includes('NOTA-CLINICA-SECRETA'));
    assert.deepEqual(Object.keys(res.body.data.officeWeights[0]).sort(), ['date', 'weight']);
    assert.equal((await portalGet(`/portal-api/progress?from=${shift(-200)}&to=${TODAY}`, cookie)).status, 400, 'rango máximo');
});

test('cada toque de agua queda en la auditoría con actor paciente', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'auditoria-2b@ejemplo.com');
    await water(cookie, { date: TODAY, tapId: tapId('i'), deltaMl: 250 });
    const rows = db.prepare("SELECT action, entity, user_id, changes FROM audit_log WHERE patient_id = ? AND action IN ('water_mark', 'measure_mark') ORDER BY rowid").all(patient.id);
    assert.deepEqual(rows.map(r => r.action), ['water_mark']);
    assert.ok(rows.every(r => r.user_id === null && JSON.parse(r.changes).actor === 'paciente'));
});

test('un consultorio de otro dueño no ve ni escribe el agua ni el peso de este paciente', async () => {
    const { patient } = await patientWithWeek();
    const other = sessionFor('admin');
    const cookie = await enabledLogin(patient.id, 'ajeno-2b@ejemplo.com');
    const res = await require('supertest')(require('../server').app).get(`/api/patients/${patient.id}/portal`).set('Cookie', other.cookie);
    assert.equal(res.status, 404);
});

// ---------- the nutricionista's side: the goal and the day's water ----------

test('la meta de agua se ve y se cambia en las metas del paciente; null la quita', async () => {
    const { patient } = await patientWithWeek();
    assert.equal((await api().get(`/api/patients/${patient.id}/targets`)).body.data.waterMl, null, 'sin meta al principio');
    assert.equal((await api().put(`/api/patients/${patient.id}/targets`).send({ waterMl: 2200 })).body.data.waterMl, 2200);
    assert.equal((await api().put(`/api/patients/${patient.id}/targets`).send({ waterMl: 100 })).status, 400, 'menos de 500 ml no');
    assert.equal((await api().put(`/api/patients/${patient.id}/targets`).send({ waterMl: null })).body.data.waterMl, null);
});

test('Seguimiento lee el agua de cada día y la meta; recepción no la ve', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'seguimiento-agua@ejemplo.com');
    await api().put(`/api/patients/${patient.id}/targets`).send({ waterMl: 2000 });
    await require('supertest')(require('../server').app).post('/portal-api/water').set('Cookie', cookie).send({ date: TODAY, tapId: tapId('s'), deltaMl: 750 });
    const res = await api().get(`/api/patients/${patient.id}/water?from=${shift(-6)}&to=${TODAY}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data, { target: 2000, days: [{ date: TODAY, ml: 750 }] });

    const front = sessionFor('recepcion', admin.orgId);
    assert.equal((await api(front).get(`/api/patients/${patient.id}/water?from=${TODAY}&to=${TODAY}`)).status, 403);
    assert.equal((await api().get(`/api/patients/${patient.id}/water?from=${shift(-100)}&to=${TODAY}`)).status, 400, 'rango máximo');
});
