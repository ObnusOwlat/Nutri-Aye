const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const request = require('supertest');
const { api, app, db, admin, sessionFor, createPatient, createRecipe, createIngredient, seedNutrients } = require('./helpers');
const portal = require('../src/repos/portal');
const { exportBackup, importBackup } = require('../src/backup/serializer');
const {
    fakeGoogle, cookieOf, googleLogin, enabledLogin, portalGet, portalPut, patientWithWeek,
    TODAY, todayKey, shift, squat, walk
} = require('./portal-helpers');

// ---------- login with Google ----------

test('entra con Google solo quien el consultorio habilitó', async () => {
    const { patient } = await patientWithWeek({ firstName: 'Sin' + Math.random().toString(36).slice(2, 6) });
    const denied = await googleLogin({ sub: 'x', email: 'nadie@ejemplo.com', email_verified: true });
    assert.match(denied.callback.headers.location, /error=no-habilitado/);
    assert.equal(denied.portalCookie, null);

    const cookie = await enabledLogin(patient.id, 'ana.portal@ejemplo.com');
    const session = await portalGet('/portal-api/session', cookie);
    assert.equal(session.status, 200);
    assert.equal(session.body.data.firstName, patient.firstName);
});

test('un email de Google no verificado o un estado falso no entran', async () => {
    const { patient } = await patientWithWeek();
    await enabledLogin(patient.id, 'verificado@ejemplo.com');

    const unverified = await googleLogin({ sub: 'y', email: 'verificado@ejemplo.com', email_verified: false });
    assert.match(unverified.callback.headers.location, /email-no-verificado/);
    assert.equal(unverified.portalCookie, null);

    const forged = await googleLogin({ sub: 'z', email: 'verificado@ejemplo.com', email_verified: true }, { state: 'estado-inventado' });
    assert.match(forged.callback.headers.location, /error=sesion/);
    assert.equal(forged.portalCookie, null);
});

test('PKCE: el desafío que va a Google es el hash del verificador que se canjea', async () => {
    const start = await request(app).get('/portal-api/auth/google');
    const challenge = new URL(start.headers.location).searchParams.get('code_challenge');
    const verifier = JSON.parse(Buffer.from(cookieOf(start, 'nutri_oauth').split('=')[1], 'base64url').toString()).verifier;
    assert.equal(challenge, crypto.createHash('sha256').update(verifier).digest('base64url'));

    const { patient } = await patientWithWeek();
    await enabledLogin(patient.id, 'pkce@ejemplo.com');
    assert.equal(typeof fakeGoogle.lastVerifier, 'string');
    assert.ok(fakeGoogle.lastVerifier.length >= 43);
});

test('una cuenta de Google ya vinculada no entra con otra cuenta del mismo email', async () => {
    const { patient } = await patientWithWeek();
    await enabledLogin(patient.id, 'vinculo@ejemplo.com', 'cuenta-original');
    const other = await googleLogin({ sub: 'cuenta-distinta', email: 'vinculo@ejemplo.com', email_verified: true });
    assert.match(other.callback.headers.location, /otra-cuenta/);
    assert.equal(other.portalCookie, null);
});

// ---------- what the patient sees ----------

test('el portal muestra comidas y ejercicios del día, sin notas ni datos internos', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'vista@ejemplo.com');

    const res = await portalGet('/portal-api/today', cookie);
    assert.equal(res.status, 200);
    const body = res.body.data;
    assert.equal(body.meals.length, 1);
    assert.equal(body.meals[0].mealType, 'lunch');
    assert.equal(body.meals[0].recipe.name, 'Arroz con verduras');
    assert.ok(Array.isArray(body.meals[0].recipe.ingredients));
    // restSec and muscles: the rest between series and the catalog's muscles (P1). Still no notes or internal fields.
    assert.deepEqual(Object.keys(body.exercises[0]).sort(), ['description', 'done', 'effort', 'id', 'isNew', 'minutes', 'muscles', 'name', 'reps', 'restSec', 'sets', 'weightKg']);
    assert.equal(body.exercises.length, 2);
    assert.equal(body.canTick, true);

    // Nothing internal leaves: patient notes, exercise notes, the staff's ids or fields
    const raw = JSON.stringify(res.body);
    assert.ok(!raw.includes('NOTA-SECRETA-DE-CONSULTA'), 'no deben salir las notas del paciente');
    assert.ok(!raw.includes('NOTA-INTERNA-EJERCICIO'), 'no deben salir las notas de un ejercicio');
    // The load of an exercise is the plan's own (the portal shows it since 2D); the ids of the staff are not
    assert.ok(!raw.includes('patientId'));
});

test('las comidas no se marcan por /checks: ese camino es solo para ejercicios', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'comidas@ejemplo.com');
    const meal = await portalPut('/portal-api/checks', cookie, { date: TODAY, itemId: 'comida-de-almuerzo', done: true });
    assert.equal(meal.status, 404);
});

test('marcar un ejercicio se guarda, se puede desmarcar y cuenta en la semana', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'tildes@ejemplo.com');

    const ticked = await portalPut('/portal-api/checks', cookie, { date: TODAY, itemId: squat.id, done: true });
    assert.equal(ticked.status, 200);
    let today = (await portalGet(`/portal-api/today?date=${TODAY}`, cookie)).body.data;
    assert.equal(today.exercises.find(e => e.id === squat.id).done, true);
    assert.equal(today.exercises.find(e => e.id === walk.id).done, false);

    const unticked = await portalPut('/portal-api/checks', cookie, { date: TODAY, itemId: squat.id, done: false });
    assert.equal(unticked.status, 200);
    today = (await portalGet('/portal-api/today', cookie)).body.data;
    assert.equal(today.exercises.find(e => e.id === squat.id).done, false);

    await portalPut('/portal-api/checks', cookie, { date: TODAY, itemId: squat.id, done: true });
    const week = await api().get(`/api/patients/${patient.id}/portal`);
    assert.equal(week.status, 200);
    // Today: the tick counts; the same weekday 7 days back has both exercises planned and unticked
    assert.equal(week.body.data.lastWeek.total, 3);
    assert.equal(week.body.data.lastWeek.done, 1);

    const checks = await api().get(`/api/patients/${patient.id}/exercise-checks?from=${shift(-6)}&to=${TODAY}`);
    assert.deepEqual(checks.body.data.map(c => c.itemId), [squat.id]);
});

// ---------- date window and tick deadline ----------

test('la fecha solo puede estar dentro de 7 días y marcar solo hoy y los 2 anteriores', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'fechas@ejemplo.com');

    assert.equal((await portalGet(`/portal-api/today?date=${shift(30)}`, cookie)).status, 400);
    assert.equal((await portalGet(`/portal-api/today?date=${shift(-30)}`, cookie)).status, 400);
    assert.equal((await portalGet(`/portal-api/today?date=${shift(-7)}`, cookie)).status, 200);
    assert.equal((await portalGet('/portal-api/today?date=no-es-fecha', cookie)).status, 400);

    const tooOld = await portalPut('/portal-api/checks', cookie, { date: shift(-3), itemId: squat.id, done: true });
    assert.equal(tooOld.status, 400);
    const future = await portalPut('/portal-api/checks', cookie, { date: shift(1), itemId: squat.id, done: true });
    assert.equal(future.status, 400);

    // Two days back is still allowed, but only for exercises planned on that day
    const twoBack = await portalPut('/portal-api/checks', cookie, { date: shift(-2), itemId: squat.id, done: true });
    assert.equal(twoBack.status, 404);
});

// ---------- separation of sessions and permissions ----------

test('la cookie del portal no entra a /api y la del personal no entra al portal', async () => {
    const { patient } = await patientWithWeek();
    const portalCookie = await enabledLogin(patient.id, 'cruzada@ejemplo.com');

    const toApi = await request(app).get('/api/patients').set('Cookie', portalCookie);
    assert.equal(toApi.status, 401);

    const staffCookie = admin.cookie;
    const toPortal = await portalGet('/portal-api/today', staffCookie);
    assert.equal(toPortal.status, 401);
    assert.equal(toPortal.body.code, 'PORTAL_UNAUTHENTICATED');
});

test('de otro consultorio no se ve ni se toca el acceso ni los ejercicios', async () => {
    const other = sessionFor('admin');
    const { patient: theirs } = await patientWithWeek({}, other);

    assert.equal((await api().get(`/api/patients/${theirs.id}/portal`)).status, 404);
    assert.equal((await api().put(`/api/patients/${theirs.id}/portal`).send({ googleEmail: 'intruso@ejemplo.com' })).status, 404);
    assert.equal((await api().delete(`/api/patients/${theirs.id}/portal`)).status, 404);
    assert.equal((await api().get(`/api/patients/${theirs.id}/exercise-checks?from=${TODAY}&to=${TODAY}`)).status, 404);
});

test('un email habilitado en otro consultorio: el login lleva a elegir (sin sesión hasta elegir)', async () => {
    const { patient } = await patientWithWeek();
    const other = sessionFor('admin');
    const { patient: otherPatient } = await patientWithWeek({}, other);
    await enabledLogin(patient.id, 'dos-consultorios@ejemplo.com');
    await api(other).put(`/api/patients/${otherPatient.id}/portal`).send({ googleEmail: 'dos-consultorios@ejemplo.com' });

    const login = await googleLogin({ sub: 'sub-dos-consultorios@ejemplo.com', email: 'dos-consultorios@ejemplo.com', email_verified: true, hd: 'ejemplo.com' });
    assert.match(login.callback.headers.location, /\/portal\/\?elegir=1/);
    assert.equal(login.portalCookie, null);
});

test('recepción no puede ver ni cambiar el acceso; nutricionista sí', async () => {
    const { patient } = await patientWithWeek();
    const front = sessionFor('recepcion', admin.orgId);
    const nutri = sessionFor('nutricionista', admin.orgId);

    assert.equal((await api(front).get(`/api/patients/${patient.id}/portal`)).status, 403);
    assert.equal((await api(front).put(`/api/patients/${patient.id}/portal`).send({ googleEmail: 'x@ejemplo.com' })).status, 403);
    assert.equal((await api(front).get(`/api/patients/${patient.id}/exercise-checks?from=${TODAY}&to=${TODAY}`)).status, 403);
    assert.equal((await api(nutri).get(`/api/patients/${patient.id}/portal`)).status, 200);
});

// ---------- enabling, changing, deactivating ----------

test('un email no se repite entre pacientes del mismo consultorio', async () => {
    const { patient } = await patientWithWeek();
    const second = await createPatient({ firstName: 'Beto' });
    assert.equal((await api().put(`/api/patients/${patient.id}/portal`).send({ googleEmail: 'compartido@ejemplo.com' })).status, 200);
    const clash = await api().put(`/api/patients/${second.id}/portal`).send({ googleEmail: 'Compartido@ejemplo.com' });
    assert.equal(clash.status, 409);
});

test('desactivar corta la sesión y queda en la auditoría; no se borra nada', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'baja@ejemplo.com');
    assert.equal((await api().delete(`/api/patients/${patient.id}/portal`)).status, 200);

    assert.equal((await portalGet('/portal-api/today', cookie)).status, 401);
    const row = db.prepare('SELECT deactivated_at FROM patient_portal_access WHERE patient_id = ?').get(patient.id);
    assert.ok(row.deactivated_at, 'queda desactivado, no borrado');

    const actions = db.prepare("SELECT action FROM audit_log WHERE entity = 'portal' AND patient_id = ? ORDER BY rowid").all(patient.id).map(r => r.action);
    assert.deepEqual(actions, ['create', 'deactivate']);

    // Enabling again gives the patient a new login
    const back = await enabledLogin(patient.id, 'baja@ejemplo.com');
    assert.equal((await portalGet('/portal-api/today', back)).status, 200);
});

test('cambiar el email cierra las sesiones del email anterior', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'viejo@ejemplo.com');
    await api().put(`/api/patients/${patient.id}/portal`).send({ googleEmail: 'nuevo@ejemplo.com' });
    assert.equal((await portalGet('/portal-api/today', cookie)).status, 401);
});

test('cerrar sesión del portal la revoca', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'salir@ejemplo.com');
    assert.equal((await request(app).post('/portal-api/logout').set('Cookie', cookie)).status, 200);
    assert.equal((await portalGet('/portal-api/today', cookie)).status, 401);
});

// ---------- hardening: first link, state, real dates, audit, restore ----------

test('el primer vínculo solo lo confirma Google para Gmail o el dominio Workspace de la cuenta', async () => {
    const { patient } = await patientWithWeek();
    await api().put(`/api/patients/${patient.id}/portal`).send({ googleEmail: 'externo@ejemplo.com' });

    // A personal address that is not Gmail: Google does not vouch for that mailbox
    const personal = await googleLogin({ sub: 'cuenta-vieja', email: 'externo@ejemplo.com', email_verified: true });
    assert.match(personal.callback.headers.location, /correo-no-verificable/);
    assert.equal(personal.portalCookie, null);

    // A Workspace domain that is not the address's domain
    const mismatch = await googleLogin({ sub: 'otra', email: 'externo@ejemplo.com', email_verified: true, hd: 'otro.com' });
    assert.match(mismatch.callback.headers.location, /correo-no-verificable/);

    // The matching Workspace domain links it
    const workspace = await googleLogin({ sub: 'sub-empresa', email: 'externo@ejemplo.com', email_verified: true, hd: 'ejemplo.com' });
    assert.ok(workspace.portalCookie);
});

test('Gmail sin dominio Workspace puede vincularse; un sub vacío no entra', async () => {
    const { patient } = await patientWithWeek();
    await api().put(`/api/patients/${patient.id}/portal`).send({ googleEmail: 'ana.gmail.prueba@gmail.com' });
    const empty = await googleLogin({ sub: '', email: 'ana.gmail.prueba@gmail.com', email_verified: true });
    assert.match(empty.callback.headers.location, /error=google/);
    assert.equal(empty.portalCookie, null);

    const gmail = await googleLogin({ sub: 'sub-gmail', email: 'ana.gmail.prueba@gmail.com', email_verified: true });
    assert.ok(gmail.portalCookie);
});

test('un state con caracteres Unicode se rechaza con redirección, no con error 500', async () => {
    const { patient } = await patientWithWeek();
    await enabledLogin(patient.id, 'state@ejemplo.com');
    const forged = await googleLogin({ sub: 'x', email: 'state@ejemplo.com', email_verified: true }, { state: 'é'.repeat(32) });
    assert.equal(forged.callback.status, 302);
    assert.match(forged.callback.headers.location, /error=sesion/);
});

test('fechas que no existen en el calendario dan 400 en el portal y en la ficha', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'calendario@ejemplo.com');
    for (const bad of ['2026-10-32', '2026-13-01', '2027-02-29', '2026-00-10']) {
        assert.equal((await portalGet(`/portal-api/today?date=${bad}`, cookie)).status, 400, bad);
        assert.equal((await portalPut('/portal-api/checks', cookie, { date: bad, itemId: squat.id, done: true })).status, 400, bad);
        assert.equal((await api().get(`/api/patients/${patient.id}/exercise-checks?from=${bad}&to=${TODAY}`)).status, 400, bad);
    }
});

test('cada tilde del portal queda en la auditoría con actor paciente, nunca con un profesional', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'auditoria@ejemplo.com');
    await portalPut('/portal-api/checks', cookie, { date: TODAY, itemId: squat.id, done: true });
    await portalPut('/portal-api/checks', cookie, { date: TODAY, itemId: squat.id, done: false });

    const rows = db.prepare("SELECT action, user_id, changes FROM audit_log WHERE entity = 'exercise_check' AND patient_id = ? ORDER BY rowid").all(patient.id);
    assert.deepEqual(rows.map(r => r.action), ['exercise_mark', 'exercise_mark']);
    assert.deepEqual(JSON.parse(rows[0].changes).done, true);
    assert.ok(rows.every(r => r.user_id === null), 'sin usuario del consultorio');
    assert.ok(rows.every(r => JSON.parse(r.changes).actor === 'paciente'));
});

test('restaurar un respaldo reasigna el consultorio del acceso y el login no cruza consultorios', async () => {
    const { patient } = await patientWithWeek({ firstName: 'Restaurada' });
    const cookie = await enabledLogin(patient.id, 'restaurada@ejemplo.com');
    assert.ok(cookie);
    const full = exportBackup({ orgId: admin.orgId });
    // Only the patient and its access: the rest of the consultorio is not part of this restore
    const backup = {
        ...full,
        tables: {
            patients: full.tables.patients.filter(r => r.id === patient.id),
            patient_portal_access: full.tables.patient_portal_access.filter(r => r.patient_id === patient.id)
        }
    };
    const other = sessionFor('admin');

    // The patient is not in the other consultorio's database yet: the backup brings it in
    db.prepare('DELETE FROM patients WHERE id = ?').run(patient.id);
    importBackup({ orgId: other.orgId }, backup);
    const row = db.prepare('SELECT org_id FROM patient_portal_access WHERE patient_id = ?').get(patient.id);
    assert.equal(row.org_id, other.orgId, 'el acceso pasa al consultorio que restaura');
    assert.equal(portal.findByGoogleEmail('restaurada@ejemplo.com').length, 1);

    // A patient and an access of different consultorios never log in together
    const { patient: theirs } = await patientWithWeek({ firstName: 'Ajena' }, other);
    db.prepare('UPDATE patient_portal_access SET org_id = ? WHERE patient_id = ?').run(admin.orgId, theirs.id);
    await api(other).put(`/api/patients/${theirs.id}/portal`).send({ googleEmail: 'mezcla@ejemplo.com' });
    db.prepare('UPDATE patient_portal_access SET org_id = ? WHERE patient_id = ?').run(admin.orgId, theirs.id);
    assert.equal(portal.findByGoogleEmail('mezcla@ejemplo.com').length, 0);
});
