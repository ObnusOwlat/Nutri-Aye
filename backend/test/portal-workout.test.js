// Patient training (P1): the session of today, the series as the patient did them, finishing (the same exercise_check
// as the tick), an abandoned session keeps its series, "la vez anterior", the staff view (clinical), and the backup.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const request = require('supertest');
const { db, api, admin, sessionFor } = require('./helpers');
const { app, enabledLogin, patientWithWeek, TODAY, shift } = require('./portal-helpers');
const { exportBackup, importBackup } = require('../src/backup/serializer');

const post = (path, cookie, body = {}) => request(app).post(path).set('Cookie', cookie || '').send(body);
const put = (path, cookie, body) => request(app).put(path).set('Cookie', cookie || '').send(body);
const get = (path, cookie) => request(app).get(path).set('Cookie', cookie || '');

const SQUAT = 'ej-sentadilla';
const WALK = 'ej-caminar';

// Each write has its own clientId, as the browser's uuid does (it is unique across the whole database)
// The session the series belongs to is the one in progress (the app sends it with every series)
const set = async (cookie, itemId, setIndex, extra = {}) => {
    const current = (await get('/portal-api/workout/current', cookie)).body.data;
    return put('/portal-api/workout/sets', cookie, {
        clientId: `serie-${crypto.randomBytes(6).toString('hex')}`, sessionId: current?.id ?? 'sin-sesion',
        writtenAt: new Date().toISOString(), itemId, setIndex, done: true, ...extra
    });
};

// A patient who starts today's session: its cookie and the session's id
async function startedFor(email) {
    const { patient } = await patientWithWeek({ firstName: 'Entrena' });
    const cookie = await enabledLogin(patient.id, email);
    const started = await post('/portal-api/workout/start', cookie, { date: TODAY });
    assert.equal(started.status, 200);
    return { patient, cookie, session: started.body.data };
}

test('empieza el entrenamiento de hoy con las series del plan; otro día no se puede, y no se duplica', async () => {
    const { patient, cookie, session } = await startedFor('entrena-uno@ejemplo.com');
    assert.equal((await post('/portal-api/workout/start', cookie, { date: shift(-1) })).status, 400);
    const squat = session.exercises.find(e => e.id === SQUAT);
    assert.equal(squat.sets.length, 4, 'las series del plan');
    assert.equal(squat.sets[0].targetReps, 12);
    assert.equal(squat.sets[0].targetKg, 40);
    assert.equal(session.progress.total, 5, '4 de la sentadilla y 1 de la caminata');
    const again = await post('/portal-api/workout/start', cookie, { date: TODAY });
    assert.equal(again.body.data.id, session.id, 'el mismo día devuelve la sesión activa');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM workout_sessions WHERE patient_id = ?').get(patient.id).n, 1);
});

test('una serie es lo que escribió la paciente: idempotente por clientId, solo ejercicios del plan', async () => {
    const { patient, cookie } = await startedFor('entrena-dos@ejemplo.com');
    // The same write sent twice (the browser retries it after a lost answer): same clientId, same result
    const sessionId = (await get('/portal-api/workout/current', cookie)).body.data.id;
    const write = { clientId: `serie-${crypto.randomBytes(6).toString('hex')}`, sessionId, writtenAt: new Date().toISOString(), itemId: SQUAT, setIndex: 1, reps: 10, weightKg: 42.5, done: true };
    const first = await put('/portal-api/workout/sets', cookie, write);
    assert.equal(first.status, 200);
    assert.equal(first.body.data.reps, 10, 'lo que hizo, no el plan');
    assert.equal(first.body.data.weightKg, 42.5);
    const replay = await put('/portal-api/workout/sets', cookie, write);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.data.clientId, write.clientId);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM set_logs WHERE patient_id = ?').get(patient.id).n, 1, 'un reenvío no duplica');
    assert.equal((await set(cookie, 'ej-noexiste', 1, { reps: 5 })).status, 404);
    assert.equal((await set(cookie, SQUAT, 21, { reps: 5 })).status, 400, 'hasta 20 series');
    assert.equal((await put('/portal-api/workout/sets', cookie, { clientId: 'serie-mala-2', itemId: SQUAT, setIndex: 1, reps: 201, done: true })).status, 400);
    const current = await get('/portal-api/workout/current', cookie);
    assert.equal(current.body.data.exercises.find(e => e.id === SQUAT).sets[0].reps, 10);
    assert.equal(current.body.data.progress.done, 1);
});

test('terminar escribe el exercise_check de cada ejercicio con todas sus series hechas, con su esfuerzo', async () => {
    const { patient, cookie } = await startedFor('entrena-tres@ejemplo.com');
    for (let i = 1; i <= 4; i++) await set(cookie, SQUAT, i, { reps: 12, weightKg: 40, effort: i === 4 ? 'hard' : 'ok' });
    await set(cookie, WALK, 1, { minutes: 30 });
    const finished = await post('/portal-api/workout/finish', cookie);
    assert.equal(finished.status, 200);
    assert.deepEqual(finished.body.data.exercisesTicked.sort(), [SQUAT, WALK].sort());
    assert.equal(finished.body.data.volumeKg, 1920, '4 × 12 × 40');
    const check = db.prepare('SELECT done_at, effort FROM exercise_checks WHERE patient_id = ? AND date = ? AND item_id = ?').get(patient.id, TODAY, SQUAT);
    assert.ok(check.done_at, 'la marca del ejercicio, igual que el tilde');
    assert.equal(check.effort, 'hard', 'el esfuerzo de la última serie que lo tuvo');
    assert.equal((await get('/portal-api/workout/current', cookie)).body.data, null, 'ya no hay sesión en curso');
    const closed = await set(cookie, SQUAT, 1, { reps: 12 });
    assert.equal(closed.status, 404, 'sin sesión en curso, la serie no tiene a qué sesión ir');
    const old = await put('/portal-api/workout/sets', cookie, { clientId: `serie-${crypto.randomBytes(6).toString('hex')}`, sessionId: finished.body.data.id, writtenAt: new Date().toISOString(), itemId: SQUAT, setIndex: 1, reps: 12, done: true });
    assert.equal(old.status, 409, 'una sesión terminada no se edita');
});

test('un ejercicio con series sin hacer no se marca al terminar', async () => {
    const { patient, cookie } = await startedFor('entrena-cuatro@ejemplo.com');
    await set(cookie, SQUAT, 1, { reps: 12, weightKg: 40 });
    const finished = await post('/portal-api/workout/finish', cookie);
    assert.ok(!finished.body.data.exercisesTicked.includes(SQUAT));
    assert.equal(finished.body.data.exercisesTicked.length, 0, 'ningún ejercicio completo');
    assert.equal(finished.body.data.exercisesTotal, 2, 'sentadilla y caminata, y ninguna quedó completa');
    assert.equal(finished.body.data.seriesPlanned, 5, '4 de la sentadilla y 1 de la caminata');
    assert.equal(finished.body.data.sets.done, 1, 'una serie hecha');
    const check = db.prepare('SELECT done_at FROM exercise_checks WHERE patient_id = ? AND date = ? AND item_id = ?').get(patient.id, TODAY, SQUAT);
    assert.equal(check, undefined, 'sin todas las series, el ejercicio queda como estaba');
});

test('una sesión de otro día que sigue activa pasa a abandonada, y sus series se conservan', async () => {
    const { patient, cookie } = await startedFor('entrena-cinco@ejemplo.com');
    // A session left open yesterday (the app was closed mid-workout)
    const old = 'sesion-de-ayer';
    const now = new Date().toISOString();
    db.prepare("UPDATE workout_sessions SET status = 'abandoned', updated_at = ? WHERE patient_id = ? AND status = 'active'").run(now, patient.id);
    db.prepare(`INSERT INTO workout_sessions (id, org_id, patient_id, date, planner_id, started_at, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, NULL, ?, 'active', ?, ?)`).run(old, admin.orgId, patient.id, shift(-1), now, now, now);
    db.prepare(`INSERT INTO set_logs (id, session_id, patient_id, item_id, ref_id, item_name, set_index, reps, weight_kg, done_at, client_id, created_at, updated_at)
        VALUES ('serie-de-ayer', ?, ?, ?, '111', 'Sentadilla', 1, 9, 40, ?, 'cliente-de-ayer', ?, ?)`).run(old, patient.id, SQUAT, now, now, now);
    const started = await post('/portal-api/workout/start', cookie, { date: TODAY });
    assert.equal(started.status, 200);
    assert.equal(db.prepare('SELECT status FROM workout_sessions WHERE id = ?').get(old).status, 'abandoned');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM set_logs WHERE session_id = ?').get(old).n, 1, 'las series de ayer siguen');
});

test('"la vez anterior" muestra las series de la última sesión terminada con ese ejercicio', async () => {
    const { patient, cookie } = await startedFor('entrena-seis@ejemplo.com');
    const now = new Date().toISOString();
    const last = 'sesion-terminada-ayer';
    db.prepare(`INSERT INTO workout_sessions (id, org_id, patient_id, date, planner_id, started_at, finished_at, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, NULL, ?, ?, 'finished', ?, ?)`).run(last, admin.orgId, patient.id, shift(-1), now, now, now, now);
    [10, 12, 11].forEach((reps, i) => db.prepare(`INSERT INTO set_logs (id, session_id, patient_id, item_id, ref_id, item_name, set_index, reps, weight_kg, done_at, client_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, '111', 'Sentadilla', ?, ?, 20, ?, ?, ?, ?)`).run(`previa-${i}`, last, patient.id, SQUAT, i + 1, reps, now, `previa-cliente-${i}`, now, now));
    const current = await get('/portal-api/workout/current', cookie);
    const squat = current.body.data.exercises.find(e => e.id === SQUAT);
    assert.equal(squat.previous.date, shift(-1));
    assert.deepEqual(squat.previous.sets, [{ reps: 10, weightKg: 20, minutes: null }, { reps: 12, weightKg: 20, minutes: null }, { reps: 11, weightKg: 20, minutes: null }]);
    assert.equal(current.body.data.exercises.find(e => e.id === WALK).previous, null, 'sin sesión anterior, nada');
});

test('terminar trae los récords nuevos contra las sesiones anteriores; la primera vez es la base', async () => {
    const { patient, cookie } = await startedFor('entrena-records@ejemplo.com');
    const now = new Date().toISOString();
    const before = 'sesion-records-ayer';
    db.prepare(`INSERT INTO workout_sessions (id, org_id, patient_id, date, planner_id, started_at, finished_at, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, NULL, ?, ?, 'finished', ?, ?)`).run(before, admin.orgId, patient.id, shift(-1), now, now, now, now);
    db.prepare(`INSERT INTO set_logs (id, session_id, patient_id, item_id, ref_id, item_name, set_index, reps, weight_kg, done_at, client_id, created_at, updated_at)
        VALUES ('previa-rec', ?, ?, ?, '111', 'Sentadilla', 1, 10, 20, ?, 'previa-cliente-rec', ?, ?)`).run(before, patient.id, SQUAT, now, now, now);
    for (let i = 1; i <= 4; i++) await set(cookie, SQUAT, i, { reps: 12, weightKg: 40 });
    const finished = await post('/portal-api/workout/finish', cookie);
    const kinds = finished.body.data.records.map(r => r.kind).sort();
    assert.deepEqual(kinds, ['bestE1rm', 'heaviest'], 'más peso y mejor 1RM; las reps a 40 kg no tienen antes');
    assert.equal(finished.body.data.records.find(r => r.kind === 'heaviest').previous, 20);
});

test('"Mis récords" trae solo los récords de la paciente que pregunta, aunque otra tenga el mismo ejercicio', async () => {
    const ana = await startedFor('mis-records-ana@ejemplo.com');
    const beto = await startedFor('mis-records-beto@ejemplo.com');
    const now = new Date().toISOString();
    const done = 'sesion-mis-records-ana';
    db.prepare(`INSERT INTO workout_sessions (id, org_id, patient_id, date, planner_id, started_at, finished_at, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, NULL, ?, ?, 'finished', ?, ?)`).run(done, admin.orgId, ana.patient.id, shift(-2), now, now, now, now);
    db.prepare(`INSERT INTO set_logs (id, session_id, patient_id, item_id, ref_id, item_name, set_index, reps, weight_kg, done_at, client_id, created_at, updated_at)
        VALUES ('mis-rec-1', ?, ?, ?, '111', 'Sentadilla', 1, 12, 40, ?, 'mis-rec-cliente-1', ?, ?)`).run(done, ana.patient.id, SQUAT, now, now, now);
    const mine = await get('/portal-api/workout/records', ana.cookie);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.data.length, 1);
    assert.equal(mine.body.data[0].heaviest.value, 40);
    assert.equal(mine.body.data[0].mostReps.date, shift(-2), 'con el día en que se hizo');
    const others = await get('/portal-api/workout/records', beto.cookie);
    assert.equal(others.status, 200);
    assert.deepEqual(others.body.data, [], 'Beto no ve los récords de Ana');
    assert.equal((await get('/portal-api/workout/records')).status, 401, 'sin sesión de paciente, nada');
});

test('la vista de staff muestra las series a la nutricionista, y a recepción no', async () => {
    const { patient, cookie } = await startedFor('entrena-siete@ejemplo.com');
    await set(cookie, SQUAT, 1, { reps: 12, weightKg: 40 });
    const clinical = await api().get(`/api/patients/${patient.id}/workouts?from=${TODAY}&to=${TODAY}`);
    assert.equal(clinical.status, 200);
    const [session] = clinical.body.data;
    assert.equal(session.sets[0].reps, 12);
    assert.equal(session.sets[0].target.reps, 12, 'lo planeado y lo hecho, juntos');
    const reception = sessionFor('recepcion', admin.orgId);
    assert.equal((await api(reception).get(`/api/patients/${patient.id}/workouts?from=${TODAY}&to=${TODAY}`)).status, 403);
});

test('las sesiones y sus series viajan en el respaldo y se restauran en otro consultorio', async () => {
    const { patient, cookie } = await startedFor('entrena-ocho@ejemplo.com');
    await set(cookie, SQUAT, 1, { reps: 12, weightKg: 40 });
    const full = exportBackup({ orgId: admin.orgId });
    const backup = { ...full, tables: {
        patients: full.tables.patients.filter(r => r.id === patient.id),
        workout_sessions: full.tables.workout_sessions.filter(r => r.patient_id === patient.id),
        set_logs: full.tables.set_logs.filter(r => r.patient_id === patient.id)
    } };
    assert.ok(backup.tables.set_logs.length >= 1);
    db.prepare('DELETE FROM patients WHERE id = ?').run(patient.id);
    const other = sessionFor('admin');
    importBackup({ orgId: other.orgId }, backup);
    const sessions = db.prepare('SELECT org_id FROM workout_sessions WHERE patient_id = ?').all(patient.id);
    assert.deepEqual(sessions.map(r => r.org_id), [other.orgId], 'la sesión pasa al consultorio que restaura');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM set_logs WHERE patient_id = ?').get(patient.id).n, backup.tables.set_logs.length);
});

test('un respaldo con una sesión que ahora está activa, con otra activa en la casa, no tira la importación: entra abandonada', async () => {
    const { patient, cookie, session: x } = await startedFor('entrena-nueve@ejemplo.com');
    await set(cookie, SQUAT, 1, { reps: 12, weightKg: 40 });
    const full = exportBackup({ orgId: admin.orgId });              // X is active in the backup
    await post('/portal-api/workout/finish', cookie);               // X finishes here
    const y = (await post('/portal-api/workout/start', cookie, { date: TODAY })).body.data;   // Y is active now
    assert.notEqual(y.id, x.id);
    const backup = { ...full, tables: {
        patients: full.tables.patients.filter(r => r.id === patient.id),
        workout_sessions: full.tables.workout_sessions.filter(r => r.patient_id === patient.id),
        set_logs: full.tables.set_logs.filter(r => r.patient_id === patient.id)
    } };
    assert.doesNotThrow(() => importBackup({ orgId: admin.orgId }, backup));
    const rows = db.prepare('SELECT id, status FROM workout_sessions WHERE patient_id = ?').all(patient.id);
    assert.equal(rows.filter(r => r.status === 'active').length, 1, 'una sola activa');
    assert.equal(db.prepare('SELECT status FROM workout_sessions WHERE id = ?').get(y.id).status, 'active', 'la que estaba en curso sigue');
    assert.equal(db.prepare('SELECT status FROM workout_sessions WHERE id = ?').get(x.id).status, 'abandoned', 'X entra abandonada');
});

test('una serie de respaldo que apunta a otra paciente no se importa', () => {
    const full = exportBackup({ orgId: admin.orgId });
    const row = full.tables.set_logs[0];
    if (!row) return;   // nothing to test without series
    const backup = { ...full, tables: { set_logs: [{ ...row, patient_id: 'paciente-que-no-existe' }] } };
    assert.throws(() => importBackup({ orgId: admin.orgId }, backup));
});

test('"la vez anterior" de una actividad por minutos trae los minutos', async () => {
    const { patient, cookie } = await startedFor('entrena-diez@ejemplo.com');
    const now = new Date().toISOString();
    const last = 'sesion-caminata-ayer';
    db.prepare(`INSERT INTO workout_sessions (id, org_id, patient_id, date, planner_id, started_at, finished_at, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, NULL, ?, ?, 'finished', ?, ?)`).run(last, admin.orgId, patient.id, shift(-1), now, now, now, now);
    db.prepare(`INSERT INTO set_logs (id, session_id, patient_id, item_id, ref_id, item_name, set_index, minutes, done_at, client_id, created_at, updated_at)
        VALUES ('caminata-previa', ?, ?, ?, 'caminar_rapido', 'Caminar rápido', 1, 25, ?, 'caminata-cliente', ?, ?)`).run(last, patient.id, WALK, now, now, now);
    const walk = (await get('/portal-api/workout/current', cookie)).body.data.exercises.find(e => e.id === WALK);
    assert.equal(walk.previous.sets[0].minutes, 25);
});

test('una serie nombra su sesión: la de otra paciente no se acepta, y una escritura más vieja no pisa a la nueva', async () => {
    const mine = await startedFor('entrena-once@ejemplo.com');
    const other = await startedFor('entrena-doce@ejemplo.com');
    const foreign = await put('/portal-api/workout/sets', mine.cookie, { clientId: `serie-${crypto.randomBytes(6).toString('hex')}`, sessionId: other.session.id, writtenAt: new Date().toISOString(), itemId: SQUAT, setIndex: 1, reps: 5, done: true });
    assert.equal(foreign.status, 404, 'la sesión de otra paciente no existe para esta');
    const newer = { clientId: `serie-${crypto.randomBytes(6).toString('hex')}`, sessionId: mine.session.id, writtenAt: '2026-10-28T12:00:00.000Z', itemId: SQUAT, setIndex: 2, reps: 12, weightKg: 40, done: true };
    await put('/portal-api/workout/sets', mine.cookie, newer);
    const older = { ...newer, clientId: `serie-${crypto.randomBytes(6).toString('hex')}`, writtenAt: '2026-10-28T11:00:00.000Z', reps: 3 };
    const late = await put('/portal-api/workout/sets', mine.cookie, older);
    assert.equal(late.status, 200);
    assert.equal(late.body.data.reps, 12, 'la escritura más nueva se conserva');
});
