// Evaluación nutricional: previsualizar, guardar, listar y desactivar (07/11). Datos ficticios.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, sessionFor, createPatient } = require('./helpers');
const { db } = require('../server');

const BASE = {
    evaluationDate: '2026-11-06', weightKg: 80, heightCm: 180, ageYears: 40, sex: 'male',
    bodyFat: { percent: 20, method: 'bioimpedance', measuredOn: '2026-11-06' },
    waistCm: 90, hipCm: 100, activityFactor: 1.55,
    goal: { kind: 'lose', mode: 'percent', value: 20 }, reference: { bmi: 22, adjust25: true }
};
const withEquation = (id = 'mifflin_st_jeor', extra = {}) => ({ ...BASE, selectedEquation: id, ...extra });
const url = (patient, tail = '') => `/api/patients/${patient.id}/evaluations${tail}`;
const rows = (patientId) => db.prepare(patientId ? 'SELECT * FROM patient_evaluations WHERE patient_id = ?' : 'SELECT * FROM patient_evaluations').all(...(patientId ? [patientId] : []));

test('previsualizar devuelve todas las ecuaciones y no guarda nada', async () => {
    const patient = await createPatient();
    const res = await api().post(url(patient, '/preview')).send(BASE);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.energy.mifflin_st_jeor.totalKcal, 2681.5);
    assert.equal(res.body.data.energy.mifflin_st_jeor.targetKcal, 2145.2);
    assert.equal(res.body.data.energy.kcal_kg_30.restingKcal, null);
    assert.equal(res.body.data.selected, null, 'no elige ecuación sola');
    assert.equal(rows(patient.id).length, 0);
});

test('previsualizar con datos incompletos informa "falta dato" sin fallar', async () => {
    const patient = await createPatient();
    const { bodyFat, ...sinGrasa } = BASE;
    const res = await api().post(url(patient, '/preview')).send(sinGrasa);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.energy.cunningham_1980.status, 'missing_data');
    assert.equal(res.body.data.energy.mifflin_st_jeor.status, 'ok');
});

test('previsualizar rechaza campos de más y números como texto', async () => {
    const patient = await createPatient();
    assert.equal((await api().post(url(patient, '/preview')).send({ ...BASE, orgId: 'otro' })).status, 400);
    assert.equal((await api().post(url(patient, '/preview')).send({ ...BASE, weightKg: '80' })).status, 400);
});

test('guardar conserva entrada, resultados completos, ecuación elegida, versión y fuente', async () => {
    const patient = await createPatient();
    const session = sessionFor('nutricionista');
    const mine = await createPatient({}, session);
    const res = await api(session).post(url(mine)).send(withEquation());
    assert.equal(res.status, 201);
    const [row] = rows().filter(r => r.patient_id === mine.id);
    assert.equal(row.org_id, session.orgId);
    assert.equal(row.evaluation_date, '2026-11-06');
    assert.equal(row.engine_version, '1.0.0');
    assert.equal(row.selected_equation_id, 'mifflin_st_jeor');
    assert.equal(row.selected_equation_version, '1990-simplified-v1');
    assert.ok(JSON.parse(row.selected_source_json).url || JSON.parse(row.selected_source_json).citation || Object.keys(JSON.parse(row.selected_source_json)).length);
    assert.equal(row.target_kcal, 2145.2);
    assert.equal(row.confirmed_by, session.userId);
    assert.ok(row.confirmed_at);
    assert.equal(JSON.parse(row.input_json).weightKg, 80);
    assert.ok(Math.abs(JSON.parse(row.results_json).energy.tinsley_ffm.restingKcal - 1941.6) < 1e-9);
    assert.equal(row.deactivated_at, null);
    assert.equal(res.body.data.id, row.id);
    assert.equal(patient.id === mine.id, false);
});

test('guardar exige una ecuación elegida con resultado completo', async () => {
    const patient = await createPatient();
    assert.equal((await api().post(url(patient)).send(BASE)).status, 400, 'sin elegir');
    const { bodyFat, ...sinGrasa } = BASE;
    const faltante = await api().post(url(patient)).send({ ...sinGrasa, selectedEquation: 'cunningham_1980' });
    assert.equal(faltante.status, 400, 'ecuación con dato faltante');
    const invalida = await api().post(url(patient)).send(withEquation('mifflin_st_jeor', { goal: { kind: 'lose', mode: 'kcal', value: 9000 } }));
    assert.equal(invalida.status, 400, 'objetivo que deja el resultado en cero o menos');
    assert.equal(rows(patient.id).length, 0);
});

test('guardar ignora el consultorio que venga en el cuerpo', async () => {
    const patient = await createPatient();
    const res = await api().post(url(patient)).send(withEquation('kcal_kg_30', { orgId: 'otro' }));
    assert.equal(res.status, 400, 'campo no admitido');
    assert.equal(rows(patient.id).length, 0);
});

test('listar: del paciente, activas, la más nueva primero, con el resumen', async () => {
    const patient = await createPatient();
    await api().post(url(patient)).send(withEquation('kcal_kg_30', { evaluationDate: '2026-11-01', bodyFat: { ...BASE.bodyFat, measuredOn: '2026-11-01' } }));
    await api().post(url(patient)).send(withEquation('mifflin_st_jeor', { evaluationDate: '2026-11-06' }));
    const res = await api().get(url(patient));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.map(e => e.evaluationDate), ['2026-11-06', '2026-11-01']);
    const [nueva] = res.body.data;
    assert.equal(nueva.equationId, 'mifflin_st_jeor');
    assert.equal(nueva.equationName, 'Mifflin-St Jeor simplificada');
    assert.equal(nueva.targetKcal, 2145.2);
    assert.ok(nueva.id && nueva.confirmedAt);
    const detalle = await api().get(url(patient, `/${nueva.id}`));
    assert.equal(detalle.body.data.input.weightKg, 80);
    assert.equal(detalle.body.data.results.energy.mifflin_st_jeor.targetKcal, 2145.2);
});

test('varias evaluaciones el mismo día son revisiones distintas', async () => {
    const patient = await createPatient();
    await api().post(url(patient)).send(withEquation());
    await api().post(url(patient)).send(withEquation('kcal_kg_25'));
    assert.equal((await api().get(url(patient))).body.data.length, 2);
});

test('desactivar no borra: la fila queda y deja de listarse', async () => {
    const patient = await createPatient();
    const { body } = await api().post(url(patient)).send(withEquation());
    const id = body.data.id;
    const res = await api().delete(url(patient, `/${id}`));
    assert.equal(res.status, 200);
    const row = db.prepare('SELECT * FROM patient_evaluations WHERE id = ?').get(id);
    assert.ok(row.deactivated_at);
    assert.ok(row.deactivated_by);
    assert.equal((await api().get(url(patient))).body.data.length, 0);
    assert.equal((await api().delete(url(patient, `/${id}`))).status, 404, 'ya desactivada');
});

test('recepción lee, pero no previsualiza, guarda ni desactiva', async () => {
    const admin = sessionFor('admin');
    const patient = await createPatient({}, admin);
    const { body } = await api(admin).post(url(patient)).send(withEquation());
    const front = sessionFor('recepcion', admin.orgId);
    assert.equal((await api(front).get(url(patient))).status, 200);
    assert.equal((await api(front).get(url(patient, `/${body.data.id}`))).status, 200);
    assert.equal((await api(front).post(url(patient, '/preview')).send(BASE)).status, 403);
    assert.equal((await api(front).post(url(patient)).send(withEquation())).status, 403);
    assert.equal((await api(front).delete(url(patient, `/${body.data.id}`))).status, 403);
    assert.equal(db.prepare('SELECT deactivated_at FROM patient_evaluations WHERE id = ?').get(body.data.id).deactivated_at, null);
});

test('otro consultorio no ve, guarda ni desactiva sobre este paciente', async () => {
    const mine = sessionFor('admin');
    const patient = await createPatient({}, mine);
    const { body } = await api(mine).post(url(patient)).send(withEquation());
    const other = sessionFor('admin');
    assert.equal((await api(other).get(url(patient))).status, 404);
    assert.equal((await api(other).get(url(patient, `/${body.data.id}`))).status, 404);
    assert.equal((await api(other).post(url(patient)).send(withEquation())).status, 404);
    assert.equal((await api(other).post(url(patient, '/preview')).send(BASE)).status, 404);
    assert.equal((await api(other).delete(url(patient, `/${body.data.id}`))).status, 404);
    assert.equal(db.prepare('SELECT deactivated_at FROM patient_evaluations WHERE id = ?').get(body.data.id).deactivated_at, null);
});

test('una evaluación de otro paciente del mismo consultorio no se mezcla por el id', async () => {
    const a = await createPatient({ firstName: 'Ana' });
    const b = await createPatient({ firstName: 'Beatriz' });
    const { body } = await api().post(url(a)).send(withEquation());
    assert.equal((await api().get(url(b, `/${body.data.id}`))).status, 404);
    assert.equal((await api().delete(url(b, `/${body.data.id}`))).status, 404);
});

test('guardar y desactivar quedan en la auditoría del consultorio', async () => {
    const session = sessionFor('nutricionista');
    const patient = await createPatient({}, session);
    const { body } = await api(session).post(url(patient)).send(withEquation());
    await api(session).delete(url(patient, `/${body.data.id}`));
    const log = db.prepare("SELECT action, org_id, patient_id FROM audit_log WHERE entity = 'evaluation' AND entity_id = ? ORDER BY id").all(body.data.id);
    assert.deepEqual(log.map(l => l.action), ['create', 'deactivate']);
    assert.ok(log.every(l => l.org_id === session.orgId && l.patient_id === patient.id));
});

test('respaldo: ida y vuelta conserva la evaluación, también desactivada', async () => {
    const session = sessionFor('admin');
    const patient = await createPatient({}, session);
    const viva = (await api(session).post(url(patient)).send(withEquation())).body.data.id;
    const baja = (await api(session).post(url(patient)).send(withEquation('kcal_kg_35'))).body.data.id;
    await api(session).delete(url(patient, `/${baja}`));
    const antes = db.prepare('SELECT * FROM patient_evaluations WHERE org_id = ? ORDER BY id').all(session.orgId);

    const exported = await api(session).get('/api/backup/export');
    assert.equal(exported.status, 200);
    assert.equal(exported.body.tables.patient_evaluations.length, 2);

    db.prepare('DELETE FROM patient_evaluations WHERE org_id = ?').run(session.orgId);
    const restored = await api(session).post('/api/backup/import').send(exported.body);
    assert.equal(restored.status, 200, JSON.stringify(restored.body));
    const despues = db.prepare('SELECT * FROM patient_evaluations WHERE org_id = ? ORDER BY id').all(session.orgId);
    assert.deepEqual(despues, antes);
    assert.ok(despues.find(r => r.id === viva) && despues.find(r => r.id === baja).deactivated_at);
});

test('respaldo: una evaluación de un paciente de otro consultorio no entra', async () => {
    const mine = sessionFor('admin');
    const patient = await createPatient({}, mine);
    await api(mine).post(url(patient)).send(withEquation());
    const exported = (await api(mine).get('/api/backup/export')).body;
    const other = sessionFor('admin');
    const before = db.prepare('SELECT COUNT(*) AS n FROM patient_evaluations').get().n;
    const res = await api(other).post('/api/backup/import').send({ ...exported, tables: { patient_evaluations: exported.tables.patient_evaluations } });
    assert.equal(res.status, 400);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM patient_evaluations').get().n, before);
});

test('respaldo: un usuario que no existe aquí no rompe la restauración', async () => {
    const session = sessionFor('admin');
    const patient = await createPatient({}, session);
    await api(session).post(url(patient)).send(withEquation());
    const exported = (await api(session).get('/api/backup/export')).body;
    exported.tables.patient_evaluations[0].confirmed_by = 'usuario-que-no-existe';
    const res = await api(session).post('/api/backup/import').send(exported);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(db.prepare('SELECT confirmed_by FROM patient_evaluations WHERE org_id = ?').get(session.orgId).confirmed_by, null);
});
