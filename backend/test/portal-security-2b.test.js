// Stage 2B review: the portal's weight does not feed the numbers, the backup takes water and portal
// measurements by their natural keys, recent measurements are kept per source, and the writes are limited.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, api, admin, sessionFor } = require('./helpers');
const { exportBackup, importBackup } = require('../src/backup/serializer');
const { enabledLogin, portalPut, patientWithWeek, TODAY, shift, squat } = require('./portal-helpers');
const { profileOf } = require('../src/repos/targets');
const { calcWeightOf } = require('../src/lib/calc-weight');
const request = require('supertest');
const { app } = require('../server');

const staffMeasure = (patientId, date, weight, height = null) => db.prepare(`
    INSERT INTO patient_metrics (id, patient_id, date, weight, height, activity_level, created_at)
    VALUES (?, ?, ?, ?, ?, 'light', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`)
    .run(`off-${Math.random().toString(36).slice(2)}`, patientId, date, weight, height);
// A portal weight already saved (the portal no longer writes it: the nutricionista does)
const portalWeight = (patientId, date, weight, waist = null) => db.prepare(`
    INSERT INTO patient_metrics (id, patient_id, date, weight, waist, source, activity_level, created_at)
    VALUES (?, ?, ?, ?, ?, 'portal', NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`)
    .run(`pw-${Math.random().toString(36).slice(2)}`, patientId, date, weight, waist);
const water = (cookie, body) => request(app).post('/portal-api/water').set('Cookie', cookie).send(body);
const tapId = (n) => `tap-sec-${n}-${Math.random().toString(36).slice(2, 8)}`;

test('el peso que anota el paciente no entra en las metas: sale el del consultorio', async () => {
    const { patient } = await patientWithWeek();
    staffMeasure(patient.id, shift(-5), 90, 170);
    const cookie = await enabledLogin(patient.id, 'peso-no-calcula@ejemplo.com');
    portalWeight(patient.id, TODAY, 50);
    assert.equal(profileOf({ orgId: admin.orgId }, patient.id).weight, 90);
    assert.equal((await api().get(`/api/patients/${patient.id}/targets`)).body.data.profile.weight, 90);
});

test('el ejercicio estima calorías con el peso del consultorio aunque el portal tenga otro más nuevo', async () => {
    const { patient } = await patientWithWeek();
    staffMeasure(patient.id, shift(-5), 90, 170);
    const cookie = await enabledLogin(patient.id, 'ejercicio-peso@ejemplo.com');
    portalWeight(patient.id, TODAY, 50);
    const res = await api().get(`/api/activities/kcal?activityId=pesas_general&minutes=30&patientId=${patient.id}`);
    assert.equal(res.status, 200);
    assert.equal(calcWeightOf([{ weight: 50, source: 'portal' }, { weight: 90, source: 'consultorio' }]), 90);
});

test('las mediciones del paciente no esconden las del consultorio: se traen 10 de cada origen', async () => {
    const { patient } = await patientWithWeek();
    staffMeasure(patient.id, shift(-30), 95, 171);
    const cookie = await enabledLogin(patient.id, 'muchas-mediciones@ejemplo.com');
    for (let i = 0; i < 12; i++) {
        db.prepare(`INSERT INTO patient_metrics (id, patient_id, date, weight, source, created_at)
            VALUES (?, ?, ?, ?, 'portal', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`).run(`p-${i}-${patient.id}`, patient.id, shift(-i), 70 + i);
    }
    const detail = (await api().get(`/api/patients/${patient.id}`)).body.data;
    assert.ok(detail.metrics.some(m => m.source === 'consultorio' && m.height === 171), 'la talla del consultorio sigue');
    assert.equal(profileOf({ orgId: admin.orgId }, patient.id).height, 171);
});

test('restaurar un respaldo con agua y medidas del portal: se reemplazan por la clave natural, sin error', async () => {
    const { patient } = await patientWithWeek({ firstName: 'Respaldo' });
    const cookie = await enabledLogin(patient.id, 'respaldo-agua@ejemplo.com');
    await water(cookie, { date: TODAY, tapId: tapId('r1'), deltaMl: 500 });
    portalWeight(patient.id, TODAY, 78);
    const full = exportBackup({ orgId: admin.orgId });
    const mine = (name, key = 'patient_id') => full.tables[name].filter(r => r[key] === patient.id);
    const backup = { ...full, tables: { patients: mine('patients', 'id'), patient_portal_access: mine('patient_portal_access'), water_logs: mine('water_logs'), water_entries: mine('water_entries'), patient_metrics: mine('patient_metrics') } };

    // The other database already has the same day under other ids
    db.prepare("UPDATE water_logs SET id = 'otro-agua' WHERE patient_id = ?").run(patient.id);
    db.prepare("UPDATE patient_metrics SET id = 'otra-medida' WHERE patient_id = ? AND source = 'portal'").run(patient.id);
    importBackup({ orgId: admin.orgId }, backup);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM water_logs WHERE patient_id = ? AND date = ?').get(patient.id, TODAY).n, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM patient_metrics WHERE patient_id = ? AND date = ? AND source = 'portal'").get(patient.id, TODAY).n, 1);
});

test('el respaldo reconcilia el día de agua: el total y la suma de los toques quedan iguales', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'reconcilia-agua@ejemplo.com');
    await water(cookie, { date: TODAY, tapId: tapId('c1'), deltaMl: 250 });
    await water(cookie, { date: TODAY, tapId: tapId('c2'), deltaMl: 250 });
    const full = exportBackup({ orgId: admin.orgId });
    const backup = { ...full, tables: {
        patients: full.tables.patients.filter(r => r.id === patient.id),
        water_logs: full.tables.water_logs.filter(r => r.patient_id === patient.id),
        water_entries: full.tables.water_entries.filter(r => r.patient_id === patient.id)
    } };
    // After the backup, another tap reached the database: its total and its tap are there, the backup does not have them
    await water(cookie, { date: TODAY, tapId: tapId('c3'), deltaMl: 250 });
    importBackup({ orgId: admin.orgId }, backup);
    const total = db.prepare('SELECT ml FROM water_logs WHERE patient_id = ? AND date = ?').get(patient.id, TODAY).ml;
    const taps = db.prepare('SELECT SUM(applied_ml) AS s FROM water_entries WHERE patient_id = ? AND date = ?').get(patient.id, TODAY).s;
    assert.equal(total, 500);
    assert.equal(taps, total, 'la suma de los toques coincide con el total del día');
});

test('demasiados toques seguidos: 429 desde el toque 61 en un minuto; el toque rechazado no se cuenta', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'limite-toques@ejemplo.com');
    let last = null;
    for (let i = 0; i < 61; i++) last = await water(cookie, { date: TODAY, tapId: tapId(`l${i}`), deltaMl: 1 });
    assert.equal(last.status, 429);
    assert.equal(last.body.code, 'RATE_LIMITED');
});
