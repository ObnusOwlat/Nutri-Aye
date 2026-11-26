// Patient progression (2D): the engine suggests from two weeks of ticks; the nutricionista applies, edits or
// dismisses; the plan changes only on her decision; the patient sees "Nuevo" for 7 days.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, api, admin, sessionFor } = require('./helpers');
const { enabledLogin, portalGet, patientWithWeek, TODAY, shift, squat } = require('./portal-helpers');
const { exportBackup, importBackup } = require('../src/backup/serializer');
const progression = require('../src/repos/portal-progression');
const portal = require('../src/repos/portal');

const REF = '111';
const dayKeys = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const exercise = (reps = 10) => ({ id: 'ej-prog', kind: 'exercise', refId: REF, name: 'Sentadilla', activityId: 'pesas_general', sets: 3, reps, weightKg: 20, restSec: 60 });
const plannerOf = (patientId) => db.prepare('SELECT id FROM week_planner WHERE patient_id = ?').get(patientId).id;

// Every day of the week carries the exercise; the last two weeks are ticked with the given effort
async function withHistory({ reps = 10, effort = 'easy', done = true } = {}) {
    const { patient } = await patientWithWeek({ firstName: 'Progre' });
    const activityPlan = Object.fromEntries(dayKeys.map(d => [d, [exercise(reps)]]));
    await api().put(`/api/planner/${plannerOf(patient.id)}`).send({ activityPlan });
    for (let n = 1; n <= 14; n++) {
        const date = shift(-n);
        const key = dayKeys[new Date(`${date}T12:00:00Z`).getUTCDay()];
        if (!activityPlan[key]) continue;
        if (!done && n % 3) continue; // two of three sessions skipped: under half of the plan done
        db.prepare(`INSERT INTO exercise_checks (id, patient_id, date, item_id, item_name, done_at, effort, created_at, updated_at)
            VALUES (?, ?, ?, 'ej-prog', 'Sentadilla', ?, ?, ?, ?)`)
            .run(`hist-${patient.id}-${n}`, patient.id, date, `${date} 10:00:00`, effort, `${date}T10:00:00Z`, `${date}T10:00:00Z`);
    }
    return patient;
}

test('dos semanas completas y fáciles: el motor sugiere +2 repeticiones, con su porqué', async () => {
    const patient = await withHistory({ reps: 10, effort: 'easy' });
    const res = await api().get(`/api/patients/${patient.id}/progression`);
    assert.equal(res.status, 200);
    const s = res.body.data.find(x => x.refId === REF);
    assert.ok(s, 'hay una sugerencia para el ejercicio');
    assert.equal(s.action, 'increase');
    assert.equal(s.from.reps, 10);
    assert.equal(s.to.reps, 12);
    assert.match(s.reason, /2 semanas completas/);
    assert.equal(s.status, 'pending');
    const again = await api().get(`/api/patients/${patient.id}/progression`);
    assert.equal(again.body.data.find(x => x.refId === REF).id, s.id, 'la misma propuesta no se guarda dos veces');
});

test('el motor parte de lo que la paciente levantó en su sesión: 14 reps con objetivo de 10 sugieren 15', async () => {
    const patient = await withHistory({ reps: 10, effort: 'easy' });
    const now = new Date().toISOString();
    const session = 'sesion-levantado';
    db.prepare(`INSERT INTO workout_sessions (id, org_id, patient_id, date, planner_id, started_at, finished_at, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, NULL, ?, ?, 'finished', ?, ?)`).run(session, admin.orgId, patient.id, shift(-1), now, now, now, now);
    [14, 14].forEach((reps, i) => db.prepare(`INSERT INTO set_logs (id, session_id, patient_id, item_id, ref_id, item_name, set_index, reps, weight_kg, done_at, client_id, created_at, updated_at)
        VALUES (?, ?, ?, 'ej-prog', ?, 'Sentadilla', ?, ?, 20, ?, ?, ?, ?)`).run(`levantado-${i}`, session, patient.id, REF, i + 1, reps, now, `levantado-cliente-${i}`, now, now));
    const s = (await api().get(`/api/patients/${patient.id}/progression`)).body.data.find(x => x.refId === REF);
    assert.equal(s.from.reps, 10, 'el plan no cambia: el from es el objetivo');
    assert.equal(s.to.reps, 15, 'desde 14 reps, +2 con tope en 15');
    assert.deepEqual(s.lifted, { reps: 14, weightKg: 20 });
});

test('aplicar cambia el ejercicio en todos los días del plan, audita y no vuelve a sugerirse', async () => {
    const patient = await withHistory({ reps: 10, effort: 'easy' });
    const s = (await api().get(`/api/patients/${patient.id}/progression`)).body.data.find(x => x.refId === REF);
    const applied = await api().post(`/api/patients/${patient.id}/progression/${s.id}/apply`);
    assert.equal(applied.status, 200);
    assert.equal(applied.body.data.status, 'applied');
    const plan = (await api().get(`/api/planner`)).body.data.find(p => p.patientId === patient.id);
    for (const day of dayKeys) assert.equal(plan.activityPlan[day][0].reps, 12, day);
    assert.equal((await api().post(`/api/patients/${patient.id}/progression/${s.id}/apply`)).status, 409, 'ya resuelta');
    const again = (await api().get(`/api/patients/${patient.id}/progression`)).body.data.find(x => x.refId === REF);
    assert.equal(again, undefined, 'después de aplicar no vuelve a sugerirse');
    const audit = db.prepare("SELECT action FROM audit_log WHERE entity = 'progression' AND patient_id = ?").all(patient.id).map(r => r.action);
    assert.deepEqual(audit, ['applied']);
});

test('una rutina cambiada a mano desde la sugerencia no se pisa: hay que calcularla de nuevo', async () => {
    const patient = await withHistory({ reps: 10, effort: 'easy' });
    const s = (await api().get(`/api/patients/${patient.id}/progression`)).body.data.find(x => x.refId === REF);
    await api().put(`/api/planner/${plannerOf(patient.id)}`).send({ activityPlan: Object.fromEntries(dayKeys.map(d => [d, [exercise(11)]])) });
    const res = await api().post(`/api/patients/${patient.id}/progression/${s.id}/apply`);
    assert.equal(res.status, 409);
    // The engine no longer proposes from the changed routine, so the first check answers
    assert.match(res.body.error, /La sugerencia cambió|cambió desde que se sugirió/);
});

test('editar aplica los números de la nutricionista; descartar no cambia el plan', async () => {
    const edited = await withHistory({ reps: 10, effort: 'easy' });
    const se = (await api().get(`/api/patients/${edited.id}/progression`)).body.data.find(x => x.refId === REF);
    const bad = await api().post(`/api/patients/${edited.id}/progression/${se.id}/edit`).send({});
    assert.equal(bad.status, 400, 'editar sin valores no pasa');
    const ok = await api().post(`/api/patients/${edited.id}/progression/${se.id}/edit`).send({ reps: 13, weightKg: 22.5 });
    assert.equal(ok.status, 200);
    const plan = (await api().get('/api/planner')).body.data.find(p => p.patientId === edited.id);
    assert.equal(plan.activityPlan.monday[0].reps, 13);
    assert.equal(plan.activityPlan.monday[0].weightKg, 22.5);

    const dismissed = await withHistory({ reps: 10, effort: 'easy' });
    const sd = (await api().get(`/api/patients/${dismissed.id}/progression`)).body.data.find(x => x.refId === REF);
    assert.equal((await api().post(`/api/patients/${dismissed.id}/progression/${sd.id}/dismiss`)).status, 200);
    const planD = (await api().get('/api/planner')).body.data.find(p => p.patientId === dismissed.id);
    assert.equal(planD.activityPlan.monday[0].reps, 10, 'el plan no cambió');
    assert.equal((await api().get(`/api/patients/${dismissed.id}/progression`)).body.data.find(x => x.refId === REF), undefined, 'descartada no vuelve');
});

test('el esfuerzo "me costó" repetido con poco cumplimiento sugiere bajar, no subir', async () => {
    const patient = await withHistory({ reps: 10, effort: 'hard', done: false });
    const s = (await api().get(`/api/patients/${patient.id}/progression`)).body.data.find(x => x.refId === REF);
    assert.ok(s, 'hay una sugerencia');
    assert.equal(s.action, 'decrease');
    assert.equal(s.to.reps, 8);
});

test('el portal guarda el esfuerzo del tilde y muestra "Nuevo" durante 7 días desde el cambio', async () => {
    const patient = await patientWithWeek();
    const cookie = await enabledLogin(patient.patient.id, 'nuevo-prog@ejemplo.com');
    const todayOk = await portalGet(`/portal-api/today?date=${TODAY}`, cookie);
    const item = todayOk.body.data.exercises.find(e => e.id === squat.id);
    assert.equal(item.isNew, false);
    const tick = await require('supertest')(require('../server').app).put('/portal-api/checks').set('Cookie', cookie)
        .send({ date: TODAY, itemId: squat.id, done: true, effort: 'hard' });
    assert.equal(tick.status, 200);
    const after = (await portalGet(`/portal-api/today?date=${TODAY}`, cookie)).body.data.exercises.find(e => e.id === squat.id);
    assert.equal(after.effort, 'hard', 'el esfuerzo vuelve con el día');
    assert.equal(
        (await require('supertest')(require('../server').app).put('/portal-api/checks').set('Cookie', cookie).send({ date: TODAY, itemId: squat.id, done: true, effort: 'extreme' })).status,
        400, 'un esfuerzo que no existe no pasa');
});

test('"Nuevo" aparece tras aplicar y se apaga pasados 7 días', async () => {
    const patient = await withHistory({ reps: 10, effort: 'easy' });
    const s = (await api().get(`/api/patients/${patient.id}/progression`)).body.data.find(x => x.refId === REF);
    await api().post(`/api/patients/${patient.id}/progression/${s.id}/apply`);
    assert.equal(progression.newRefsFor(patient.id).has(REF), true);
    const eightDaysLater = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
    assert.equal(progression.newRefsFor(patient.id, eightDaysLater).has(REF), false);
});

test('recepción no ve ni decide sugerencias; otro consultorio no encuentra al paciente', async () => {
    const patient = await withHistory({ reps: 10, effort: 'easy' });
    const front = sessionFor('recepcion', admin.orgId);
    assert.equal((await api(front).get(`/api/patients/${patient.id}/progression`)).status, 403);
    const s = (await api().get(`/api/patients/${patient.id}/progression`)).body.data.find(x => x.refId === REF);
    assert.equal((await api(front).post(`/api/patients/${patient.id}/progression/${s.id}/apply`)).status, 403);
    const other = sessionFor('admin');
    assert.equal((await api(other).get(`/api/patients/${patient.id}/progression`)).status, 404);
});

test('las sugerencias viajan en el respaldo con su consultorio, y se restauran en otro', async () => {
    const patient = await withHistory({ reps: 10, effort: 'easy' });
    await api().get(`/api/patients/${patient.id}/progression`);
    const full = exportBackup({ orgId: admin.orgId });
    const backup = { ...full, tables: {
        patients: full.tables.patients.filter(r => r.id === patient.id),
        progression_suggestions: full.tables.progression_suggestions.filter(r => r.patient_id === patient.id)
    } };
    assert.ok(backup.tables.progression_suggestions.length >= 1);
    db.prepare('DELETE FROM patients WHERE id = ?').run(patient.id);
    const other = sessionFor('admin');
    importBackup({ orgId: other.orgId }, backup);
    const org = db.prepare('SELECT DISTINCT org_id FROM progression_suggestions WHERE patient_id = ?').all(patient.id).map(r => r.org_id);
    assert.deepEqual(org, [other.orgId], 'la sugerencia pasa al consultorio que restaura');
});

test('la lista de la sugerencia es de lectura del paciente solo por la regla de rango: los datos del motor no salen', async () => {
    const patient = await withHistory({ reps: 10, effort: 'easy' });
    const cookie = await enabledLogin(patient.id, 'sin-motor@ejemplo.com');
    const raw = JSON.stringify((await portalGet(`/portal-api/today?date=${TODAY}`, cookie)).body);
    assert.ok(!raw.includes('progression') && !raw.includes('reason'), 'el portal no recibe el porqué del motor');
});

test('el historial muestra lo decidido, lo más nuevo primero; recepción no lo ve', async () => {
    const patient = await withHistory({ reps: 10, effort: 'easy' });
    const s = (await api().get(`/api/patients/${patient.id}/progression`)).body.data.find(x => x.refId === REF);
    await api().post(`/api/patients/${patient.id}/progression/${s.id}/apply`);
    const history = (await api().get(`/api/patients/${patient.id}/progression/history`)).body.data;
    assert.equal(history.length, 1);
    assert.equal(history[0].status, 'applied');
    assert.equal(history[0].itemName, 'Sentadilla');
    assert.equal(history[0].from.reps, 10);
    assert.equal(history[0].to.reps, 12);
    const front = sessionFor('recepcion', admin.orgId);
    assert.equal((await api(front).get(`/api/patients/${patient.id}/progression/history`)).status, 403);
});

test('editar guarda en el historial los números que quedaron en la rutina, no los de la sugerencia', async () => {
    const patient = await withHistory({ reps: 10, effort: 'easy' });
    const s = (await api().get(`/api/patients/${patient.id}/progression`)).body.data.find(x => x.refId === REF);
    await api().post(`/api/patients/${patient.id}/progression/${s.id}/edit`).send({ reps: 13 });
    const h = (await api().get(`/api/patients/${patient.id}/progression/history`)).body.data;
    assert.equal(h[0].status, 'edited');
    assert.equal(h[0].to.reps, 13, 'el historial muestra 13, lo que la nutricionista escribió');
});


// ---------- security review of 2D: stale suggestions, no-op actions, users from another installation ----------

const statusesOf = (patientId, refId) => db.prepare('SELECT status FROM progression_suggestions WHERE patient_id = ? AND ref_id = ? ORDER BY created_at').all(patientId, refId).map(r => r.status);
const hardenHistory = (patientId) => db.prepare("UPDATE exercise_checks SET effort = 'hard' WHERE patient_id = ?").run(patientId);

test('una sugerencia pendiente que el motor ya no hace no se puede aplicar: 409 aunque la fila siga pendiente', async () => {
    const patient = await withHistory({ reps: 10, effort: 'easy' });
    const s = (await api().get(`/api/patients/${patient.id}/progression`)).body.data.find(x => x.refId === REF);
    hardenHistory(patient.id); // the patient now says "me costó" every day: the engine makes no increase
    const res = await api().post(`/api/patients/${patient.id}/progression/${s.id}/apply`);
    assert.equal(res.status, 409);
    assert.match(res.body.error, /La sugerencia cambió/);
    const plan = (await api().get('/api/planner')).body.data.find(p => p.patientId === patient.id);
    assert.equal(plan.activityPlan.monday[0].reps, 10, 'la rutina no cambió');
});

test('las pendientes que el motor ya no propone quedan superseded y no se acumulan', async () => {
    const patient = await withHistory({ reps: 10, effort: 'easy' });
    await api().get(`/api/patients/${patient.id}/progression`);
    assert.deepEqual(statusesOf(patient.id, REF), ['pending']);
    // The routine changes by hand: the proposal is now 11 -> 13, and the old 10 -> 12 is no longer made
    await api().put(`/api/planner/${plannerOf(patient.id)}`).send({ activityPlan: Object.fromEntries(dayKeys.map(d => [d, [exercise(11)]])) });
    const list = (await api().get(`/api/patients/${patient.id}/progression`)).body.data;
    assert.equal(list.find(x => x.refId === REF).from.reps, 11);
    await api().get(`/api/patients/${patient.id}/progression`);
    assert.deepEqual(statusesOf(patient.id, REF).sort(), ['pending', 'superseded'], 'una pendiente por ejercicio, la vieja queda como historia');
});

test('aplicar o editar una propuesta que no cambia la rutina responde 400; "review" no se aplica', async () => {
    const patient = await withHistory({ reps: 10, effort: 'easy' });
    const s = (await api().get(`/api/patients/${patient.id}/progression`)).body.data.find(x => x.refId === REF);
    const sameEdit = await api().post(`/api/patients/${patient.id}/progression/${s.id}/edit`).send({ reps: 10, sets: 3 });
    assert.equal(sameEdit.status, 400, 'editar con los mismos números no cambia nada');
    // A pending review suggestion (no change by design) is never applied
    const reviewId = 'review-' + Math.random().toString(36).slice(2, 8);
    db.prepare(`INSERT INTO progression_suggestions (id, org_id, patient_id, ref_id, item_name, action, from_json, to_json, reason, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'Sentadilla', 'review', ?, ?, 'revisar', 'pending', ?, ?)`)
        .run(reviewId, admin.orgId, patient.id, REF, JSON.stringify({ sets: 3, reps: 10 }), JSON.stringify({ sets: 3, reps: 10 }), new Date().toISOString(), new Date().toISOString());
    const res = await api().post(`/api/patients/${patient.id}/progression/${reviewId}/apply`);
    assert.equal(res.status, 400);
    assert.match(res.body.error, /solo se puede descartar/);
});

test('un respaldo que nombra a un usuario de otra instalación se restaura con esa referencia en null', async () => {
    const patient = await withHistory({ reps: 10, effort: 'easy' });
    const s = (await api().get(`/api/patients/${patient.id}/progression`)).body.data.find(x => x.refId === REF);
    await api().post(`/api/patients/${patient.id}/progression/${s.id}/apply`);
    const full = exportBackup({ orgId: admin.orgId });
    const rows = full.tables.progression_suggestions.filter(r => r.patient_id === patient.id).map(r => ({ ...r, decided_by: 'usuario-de-otra-instalacion' }));
    const backup = { ...full, tables: { patients: full.tables.patients.filter(r => r.id === patient.id), progression_suggestions: rows } };
    db.prepare('DELETE FROM patients WHERE id = ?').run(patient.id);
    const other = sessionFor('admin');
    importBackup({ orgId: other.orgId }, backup);
    const row = db.prepare('SELECT decided_by, status FROM progression_suggestions WHERE id = ?').get(s.id);
    assert.equal(row.decided_by, null, 'la referencia a un usuario que no existe aquí queda en null');
    assert.equal(row.status, 'applied', 'la decisión se conserva');
});
