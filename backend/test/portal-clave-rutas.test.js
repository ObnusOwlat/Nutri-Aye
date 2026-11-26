// Clave del paciente, paso 2: pedir el enlace, fijar la clave, entrar con clave y elegir consultorio. Correo: un falso en memoria.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { db, api, admin, sessionFor } = require('./helpers');
const { app, cookieOf, patientWithWeek, portalGet } = require('./portal-helpers');
const routes = require('../src/routes/portal-password');
const mailerLib = require('../src/lib/mailer');
const portal = require('../src/repos/portal');
const pw = require('../src/repos/portal-password');

app.set('trust proxy', true);   // las pruebas de límite por IP mandan X-Forwarded-For
let n = 0;
let sent = [];
mailerLib.setForTests({ configured: true, send: async (m) => { sent.push(m); return { ok: true }; } });
beforeEach(() => { sent = []; routes.resetLimits(); });
const flush = () => routes.settled();

const accessOf = (patientId) => db.prepare('SELECT * FROM patient_portal_access WHERE patient_id = ?').get(patientId);
async function enabled(email = `cl${++n}@ejemplo.com`, session = admin) {
    const { patient } = await patientWithWeek({ firstName: `Pac${n}` }, session);
    assert.equal((await api(session).put(`/api/patients/${patient.id}/portal`).send({ googleEmail: email })).status, 200);
    return { patient, email, access: accessOf(patient.id) };
}
const post = (path, body, cookie = '', ip) => {
    const r = request(app).post(path).set('Cookie', cookie).send(body);
    return ip ? r.set('X-Forwarded-For', ip) : r;
};
const request1 = (email, ip) => post('/portal-api/auth/password/request', { email }, '', ip);
const tokenFrom = (mail) => mail.text.match(/#clave=([\w-]+)/)[1];
const PASS = 'una clave larga 123';
async function withPassword(x, password = PASS) {
    await request1(x.email); await flush();
    const res = await post('/portal-api/auth/password/reset', { token: tokenFrom(sent.at(-1)), password });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    sent = [];
}
const login = (email, password) => post('/portal-api/auth/password', { email, password });

test('methods: dice qué se ofrece', async () => {
    const res = await request(app).get('/portal-api/auth/methods');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.password, true);
    assert.equal(res.body.data.mail, true);
});

test('pedir el enlace: misma respuesta exista o no el correo, y solo sale correo si hay un acceso activo', async () => {
    const ok = await enabled();
    const off = await enabled();
    await api().delete(`/api/patients/${off.patient.id}/portal`);
    const responses = [];
    for (const email of [ok.email, 'nadie@ejemplo.com', off.email]) responses.push(await request1(email));
    await flush();
    assert.deepEqual(responses.map(r => r.status), [202, 202, 202]);
    assert.equal(new Set(responses.map(r => JSON.stringify(r.body))).size, 1, 'cuerpos idénticos');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, ok.email);
});

test('el correo del enlace: solo el enlace, 30 minutos, sin consultorio ni nombre ni datos clínicos', async () => {
    const x = await enabled();
    await request1(x.email); await flush();
    const mail = sent[0];
    assert.match(mail.text, /\/portal\/#clave=[\w-]{40,}/);
    assert.match(mail.text, /30 minutos/);
    const all = `${mail.subject} ${mail.text} ${mail.html || ''}`;
    for (const secret of ['Consultorio', 'Pac', 'NOTA-SECRETA', 'plan', 'peso']) assert.ok(!all.includes(secret), `no debe nombrar ${secret}`);
    const row = db.prepare('SELECT * FROM portal_password_tokens').get();
    assert.ok(!all.includes(row.token_hash));
});

test('sin correo configurado: la misma respuesta y nada sale', async () => {
    const x = await enabled();
    mailerLib.setForTests({ configured: false, send: async () => { throw new Error('no debería enviar'); } });
    const res = await request1(x.email); await flush();
    mailerLib.setForTests({ configured: true, send: async (m) => { sent.push(m); return { ok: true }; } });
    assert.equal(res.status, 202);
    assert.equal(sent.length, 0);
});

test('límites del pedido: 3 por hora por correo (en silencio, también para inexistentes) y 5 por IP', async () => {
    const x = await enabled();
    const bodies = [];
    for (let i = 0; i < 5; i++) bodies.push(await request1(x.email, '10.0.0.1'));
    await flush();
    assert.ok(bodies.every(r => r.status === 202), 'el límite por correo no se nota');
    assert.equal(sent.length, 3);
    const inventado = [];
    for (let i = 0; i < 5; i++) inventado.push((await request1('inventado@ejemplo.com', `10.0.1.${i}`)).status);
    assert.deepEqual(inventado, [202, 202, 202, 202, 202]);
    const ip = [];
    for (let i = 0; i < 6; i++) ip.push((await request1(`otro${i}@ejemplo.com`, '10.0.0.9')).status);
    assert.deepEqual(ip, [202, 202, 202, 202, 202, 429]);
});

test('usar el enlace: fija la clave, cierra sesiones, no abre sesión, avisa por correo y se gasta', async () => {
    const x = await enabled();
    const old = portal.createSession(x.access.id);
    await request1(x.email); await flush();
    const token = tokenFrom(sent[0]);
    const short = await post('/portal-api/auth/password/reset', { token, password: 'corta' });
    assert.equal(short.status, 400);
    assert.equal(accessOf(x.patient.id).password_hash, null);
    const res = await post('/portal-api/auth/password/reset', { token, password: PASS }); await flush();
    assert.equal(res.status, 200);
    assert.equal(cookieOf(res, 'nutri_pid'), null, 'no abre sesión');
    assert.equal(portal.resolveSession(old), null);
    assert.ok(accessOf(x.patient.id).password_hash);
    assert.equal(sent.length, 2, 'el enlace y el aviso de cambio');
    assert.match(sent[1].text, /clave/i);
    assert.ok(!sent[1].text.includes(PASS));
    const again = await post('/portal-api/auth/password/reset', { token, password: PASS });
    assert.equal(again.status, 400);
    assert.equal((await post('/portal-api/auth/password/reset', { token: 'inventado', password: PASS })).status, 400);
    assert.equal(again.body.error, (await post('/portal-api/auth/password/reset', { token: 'inventado', password: PASS })).body.error);
});

test('entrar con clave: sesión propia, nada en el historial y un solo mensaje de error', async () => {
    const x = await enabled();
    await withPassword(x);
    const before = db.prepare('SELECT COUNT(*) AS c FROM audit_log WHERE org_id = ?').get(x.access.org_id).c;
    const res = await login(x.email.toUpperCase(), PASS);
    assert.equal(res.status, 200);
    const cookie = cookieOf(res, 'nutri_pid');
    assert.ok(cookie);
    assert.equal((await portalGet('/portal-api/session', cookie)).body.data.hasPassword, true);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM audit_log WHERE org_id = ?').get(x.access.org_id).c, before, 'entrar no deja historial');
    const bad = await login(x.email, 'mala mala mala');
    const ghost = await login('nadie@ejemplo.com', 'mala mala mala');
    assert.equal(bad.status, 401);
    assert.deepEqual(bad.body, ghost.body);
    const failed = db.prepare("SELECT org_id, patient_id FROM audit_log WHERE action = 'portal_login_failed'").all();
    assert.equal(failed.length, 2);
    assert.ok(failed.every(f => f.org_id === null && f.patient_id === null), 'el fallo no llega a ningún consultorio');
});

test('un acceso sin clave no entra con clave, y un acceso pausado entra pero no ve datos', async () => {
    const x = await enabled();
    assert.equal((await login(x.email, PASS)).status, 401);
    await withPassword(x);
    await api().post(`/api/patients/${x.patient.id}/portal/pause`);
    const res = await login(x.email, PASS);
    assert.equal(res.status, 200);
    assert.equal((await portalGet('/portal-api/today', cookieOf(res, 'nutri_pid'))).status, 403);
});

test('el mismo correo en dos consultorios: una clave para los dos y se elige a cuál entrar, sin vincular Google', async () => {
    const email = `doble${++n}@ejemplo.com`;
    const a = await enabled(email);
    const b = await enabled(email, sessionFor('admin'));
    await withPassword(a);
    for (const x of [a, b]) assert.ok(accessOf(x.patient.id).password_hash);
    const res = await login(email, PASS);
    assert.equal(res.status, 200);
    assert.equal(cookieOf(res, 'nutri_pid'), null, 'todavía sin sesión');
    const pick = cookieOf(res, 'nutri_pick');
    assert.ok(pick);
    const choices = await request(app).get('/portal-api/auth/choices').set('Cookie', pick);
    assert.equal(choices.body.data.choices.length, 2);
    assert.ok(!JSON.stringify(choices.body).includes(email));
    const chosen = await request(app).post('/portal-api/auth/choose').set('Cookie', pick).send({ accessId: a.access.id });
    assert.equal(chosen.status, 200);
    assert.ok(cookieOf(chosen, 'nutri_pid'));
    assert.equal(accessOf(a.patient.id).google_sub, null, 'elegir con clave no vincula Google');
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action LIKE 'login%' AND org_id IS NOT NULL").get().c, 0);
});

test('un consultorio habilitado después nace sin clave: entra directo al que sí la tiene', async () => {
    const email = `tarde${++n}@ejemplo.com`;
    const a = await enabled(email);
    await withPassword(a);
    await enabled(email, sessionFor('admin'));
    const res = await login(email, PASS);
    assert.ok(cookieOf(res, 'nutri_pid'));
    assert.equal(cookieOf(res, 'nutri_pick'), null);
});

test('10 fallos por correo piden esperar; Google y el enlace siguen; usar el enlace limpia el contador', async () => {
    const x = await enabled();
    await withPassword(x);
    for (let i = 0; i < 10; i++) assert.equal((await login(x.email, 'mala mala mala')).status, 401);
    const locked = await login(x.email, PASS);
    assert.equal(locked.status, 429, 'ni la clave buena entra mientras dura la espera');
    assert.match(locked.body.error, /Google|enlace/);
    assert.equal((await request1(x.email)).status, 202, 'el enlace se puede pedir');
    await flush();
    await post('/portal-api/auth/password/reset', { token: tokenFrom(sent.at(-1)), password: 'clave nueva larga 456' });
    assert.equal((await login(x.email, 'clave nueva larga 456')).status, 200, 'el enlace limpió el contador');
});

test('los contadores en memoria tienen tope', () => {
    const c = routes.counters.email;
    for (let i = 0; i < 6000; i++) c.fail(`k${i}`);
    assert.ok(c.size() <= 5000);
});

test('desde la sesión: la primera clave exige un ingreso reciente; cambiarla exige la clave actual', async () => {
    const x = await enabled();
    const fresh = portal.createSession(x.access.id);
    const cookie = `nutri_pid=${fresh}`;
    const put = (c, body) => request(app).put('/portal-api/password').set('Cookie', c).send(body);
    const first = await put(cookie, { password: PASS }); await flush();
    assert.equal(first.status, 200);
    assert.ok(accessOf(x.patient.id).password_hash);
    assert.ok(sent.at(-1).text.includes('clave'), 'avisa por correo');
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'portal_password_set' AND patient_id = ?").get(x.patient.id).c, 1);
    // ya tiene clave: crear otra sin la actual se rechaza, con la mala también
    assert.equal((await put(cookie, { password: 'otra clave larga 777' })).status, 403);
    assert.equal((await put(cookie, { password: 'otra clave larga 777', current: 'mala mala mala' })).status, 403);
    const other = portal.createSession(x.access.id);
    const ok = await put(cookie, { password: 'otra clave larga 777', current: PASS });
    assert.equal(ok.status, 200);
    assert.equal(portal.resolveSession(other), null, 'las otras sesiones se cierran');
    assert.ok(portal.resolveSession(fresh), 'la propia sigue');
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'portal_password_reset' AND patient_id = ?").get(x.patient.id).c, 1);
});

test('una sesión vieja no puede crear la primera clave', async () => {
    const x = await enabled();
    const old = portal.createSession(x.access.id);
    db.prepare("UPDATE portal_sessions SET created_at = ? WHERE access_id = ?").run(new Date(Date.now() - 20 * 60000).toISOString(), x.access.id);
    const res = await request(app).put('/portal-api/password').set('Cookie', `nutri_pid=${old}`).send({ password: PASS });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'PORTAL_REAUTH');
    assert.equal(accessOf(x.patient.id).password_hash, null);
});

test('la nutricionista no puede fijar la clave: ni por la ficha ni por el alta', async () => {
    const x = await enabled();
    await api().put(`/api/patients/${x.patient.id}/portal`).send({ googleEmail: x.email, password: PASS, passwordHash: 'x' });
    assert.equal(accessOf(x.patient.id).password_hash, null);
    assert.equal((await api().put(`/api/patients/${x.patient.id}/portal/password`).send({ password: PASS })).status, 404);
    assert.equal(pw.verifyLogin(x.email, PASS).length, 0);
});
