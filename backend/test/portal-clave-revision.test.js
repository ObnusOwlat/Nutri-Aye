// Revisión de seguridad de #102 (R102-01 a R102-05) y el contador por IP.
const { test, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const { db, api, admin, sessionFor } = require('./helpers');
const { app, cookieOf, patientWithWeek } = require('./portal-helpers');
const routes = require('../src/routes/portal-password');
const mailerLib = require('../src/lib/mailer');
const portal = require('../src/repos/portal');
const pw = require('../src/repos/portal-password');
const { createEscalating } = require('../src/lib/attempts');

app.set('trust proxy', true);
let n = 0;
let sent = [];
mailerLib.setForTests({ configured: true, send: async (m) => { sent.push(m); return { ok: true }; } });
beforeEach(() => { sent = []; routes.resetLimits(); });
const PASS = 'una clave larga 123';
const accessOf = (patientId) => db.prepare('SELECT * FROM patient_portal_access WHERE patient_id = ?').get(patientId);
async function enabled(email, session = admin) {
    const { patient } = await patientWithWeek({ firstName: `Rev${++n}` }, session);
    assert.equal((await api(session).put(`/api/patients/${patient.id}/portal`).send({ googleEmail: email })).status, 200);
    return { patient, email, access: accessOf(patient.id), session };
}
const login = (email, password, ip) => { const r = request(app).post('/portal-api/auth/password').send({ email, password }); return ip ? r.set('X-Forwarded-For', ip) : r; };
const choose = (cookie, accessId) => request(app).post('/portal-api/auth/choose').set('Cookie', cookie).send({ accessId });
async function twoWithPassword() {
    const email = `rev${++n}@ejemplo.com`;
    const a = await enabled(email);
    const b = await enabled(email, sessionFor('admin'));
    pw.setPasswordForEmail(email, PASS, { via: 'enlace' });
    return { email, a, b };
}
async function waiting(email) {
    const res = await login(email, PASS);
    const pick = cookieOf(res, 'nutri_pick');
    assert.ok(pick, 'hay una espera de elección');
    return pick;
}
async function assertDead(pick, ...accessIds) {
    for (const id of accessIds) {
        const res = await choose(pick, id);
        assert.equal(res.status, 401, 'la espera vieja no puede elegir');
        assert.equal(cookieOf(res, 'nutri_pid'), null, 'ni abrir sesión');
    }
}

test('R102-01: la espera hecha con la clave vieja no sobrevive a un cambio por enlace', async () => {
    const { email, a, b } = await twoWithPassword();
    const pick = await waiting(email);
    pw.setPasswordForEmail(email, 'clave nueva larga 456', { via: 'enlace' });
    await assertDead(pick, a.access.id, b.access.id);
});

test('R102-01: ni a un cambio desde la sesión', async () => {
    const { email, a, b } = await twoWithPassword();
    const pick = await waiting(email);
    const session = portal.resolveSession(portal.createSession(a.access.id));
    // con la clave actual
    const token = portal.createSession(a.access.id);
    const res = await request(app).put('/portal-api/password').set('Cookie', `nutri_pid=${token}`).send({ password: 'clave nueva larga 456', current: PASS });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(session);
    await assertDead(pick, a.access.id, b.access.id);
});

test('R102-01: ni a apagar y volver a habilitar el mismo acceso', async () => {
    const { email, a, b } = await twoWithPassword();
    const pick = await waiting(email);
    await api().delete(`/api/patients/${a.patient.id}/portal`);
    await api().put(`/api/patients/${a.patient.id}/portal`).send({ googleEmail: email });
    await assertDead(pick, a.access.id, b.access.id);
});

test('R102-01: una espera de Google no se toca (no depende de la clave)', async () => {
    const choice = require('../src/repos/portal-choice');
    const { email, a } = await twoWithPassword();
    const token = choice.wait('google', { sub: 's', vouches: true, email }, [{ id: a.access.id }]);
    pw.setPasswordForEmail(email, 'clave nueva larga 456', { via: 'enlace' });
    assert.ok(choice.find(token));
});

test('R102-02: el login hace el mismo trabajo con 0, 1, 2 o 3 accesos, con la clave buena o mala', async () => {
    const counts = [];
    const spy = mock.method(crypto, 'scryptSync');
    const work = (email, password) => { spy.mock.resetCalls(); pw.verifyLogin(email, password); return spy.mock.calls.length; };
    const make = async (k) => { const email = `trabajo${++n}@ejemplo.com`; for (let i = 0; i < k; i++) await enabled(email, i ? sessionFor('admin') : admin); if (k) pw.setPasswordForEmail(email, PASS, { via: 'enlace' }); return email; };
    for (const k of [0, 1, 2, 3]) {
        const email = await make(k);
        counts.push(work(email, 'mala mala mala'), work(email, PASS));
    }
    counts.push(work('x@ejemplo.com', 'a'.repeat(300)), work('x@ejemplo.com', ''));
    spy.mock.restore();
    assert.equal(new Set(counts).size, 1, `trabajo distinto: ${counts}`);
    assert.ok(counts[0] >= 1);
});

test('R102-02: claves distintas en dos consultorios siguen entrando al que corresponde', async () => {
    const email = `dist${++n}@ejemplo.com`;
    const a = await enabled(email);
    const b = await enabled(email, sessionFor('admin'));
    pw.setPasswordForEmail(email, PASS, { via: 'enlace' });
    const tokenB = portal.createSession(b.access.id);
    const set = await request(app).put('/portal-api/password').set('Cookie', `nutri_pid=${tokenB}`).send({ password: 'clave solo de B 789', current: PASS });
    assert.equal(set.status, 200);
    const resA = await login(email, PASS);
    assert.ok(cookieOf(resA, 'nutri_pid'), 'la clave vieja abre solo A');
    assert.equal(cookieOf(resA, 'nutri_pick'), null);
    const resB = await login(email, 'clave solo de B 789');
    assert.ok(cookieOf(resB, 'nutri_pid'));
});

test('R102-02: una clave de más de 200 caracteres se rechaza, no se recorta', async () => {
    const x = await enabled(`largo${++n}@ejemplo.com`);
    pw.setPasswordForEmail(x.email, PASS, { via: 'enlace' });
    assert.deepEqual(pw.verifyLogin(x.email, PASS + 'x'.repeat(300)), []);
});

test('R102-03: la demora cuenta 10 fallos DENTRO de una hora, no los espaciados', () => {
    const t = { now: Date.UTC(2026, 10, 5) };
    const stub = mock.method(Date, 'now', () => t.now);
    const lim = createEscalating({ free: 9, windowMs: 3600000, baseMs: 60000, maxMs: 900000 });
    for (let i = 0; i < 40; i++) { lim.fail('k'); t.now += 30 * 60000; assert.equal(lim.waitMs('k'), 0, `fallo ${i}`); }
    const fast = createEscalating({ free: 9, windowMs: 3600000, baseMs: 60000, maxMs: 900000 });
    for (let i = 0; i < 10; i++) { fast.fail('j'); t.now += 1000; }
    assert.ok(fast.waitMs('j') > 0);
    t.now += 61 * 60000;
    assert.equal(fast.waitMs('j'), 0, 'pasada la hora, vence');
    fast.fail('j');
    assert.equal(fast.waitMs('j'), 0, 'y se cuenta de nuevo desde uno');
    stub.mock.restore();
});

test('R102-04: si falla la escritura, el enlace NO se gasta', async () => {
    const x = await enabled(`atomico${++n}@ejemplo.com`);
    const token = pw.createToken(x.email);
    db.exec("CREATE TRIGGER falla_clave BEFORE UPDATE OF password_hash ON patient_portal_access BEGIN SELECT RAISE(ABORT, 'falla inducida'); END");
    try {
        const res = await request(app).post('/portal-api/auth/password/reset').send({ token, password: PASS });
        assert.ok(res.status >= 400);
    } finally { db.exec('DROP TRIGGER falla_clave'); }
    assert.equal(accessOf(x.patient.id).password_hash, null);
    assert.equal(pw.peekToken(token), x.email, 'el enlace sigue vigente');
    const ok = await request(app).post('/portal-api/auth/password/reset').send({ token, password: PASS });
    assert.equal(ok.status, 200);
});

test('R102-05: desde la sesión tampoco se acepta la clave igual al correo', async () => {
    const email = 'abcdefghijkl@ejemplo.com';
    const x = await enabled(email);
    const token = portal.createSession(x.access.id);
    const res = await request(app).put('/portal-api/password').set('Cookie', `nutri_pid=${token}`).send({ password: email });
    assert.equal(res.status, 400);
    assert.equal(accessOf(x.patient.id).password_hash, null);
});

test('un ingreso bueno no borra el contador de fallos de la IP', async () => {
    const x = await enabled(`ip${++n}@ejemplo.com`);
    pw.setPasswordForEmail(x.email, PASS, { via: 'enlace' });
    const ip = '10.9.9.9';
    for (let i = 0; i < 19; i++) assert.equal((await login(`nadie${i}@ejemplo.com`, 'mala mala mala', ip)).status, 401);
    assert.equal((await login(x.email, PASS, ip)).status, 200);
    assert.equal((await login('otro@ejemplo.com', 'mala mala mala', ip)).status, 401);
    assert.equal((await login(x.email, PASS, ip)).status, 429, 'ya van 20 fallos en la ventana');
});

test('el tope de 3 claves distintas por correo se cumple al crear la 4.ª desde la sesión', async () => {
    const email = `tope${++n}@ejemplo.com`;
    const four = [];
    for (let i = 0; i < 4; i++) four.push(await enabled(email, i ? sessionFor('admin') : admin));
    pw.setPasswordForEmail(email, PASS, { via: 'enlace' });   // las 4 con la misma clave: 1 distinta
    const put = async (x, password) => request(app).put('/portal-api/password')
        .set('Cookie', `nutri_pid=${portal.createSession(x.access.id)}`).send({ password, current: PASS });
    assert.equal((await put(four[0], 'clave distinta uno 111')).status, 200);   // 2 distintas
    assert.equal((await put(four[1], 'clave distinta dos 222')).status, 200);   // 3 distintas
    const fourth = await put(four[2], 'clave distinta tres 333');              // sería la 4.ª: no entraría nunca
    assert.equal(fourth.status, 400);
    assert.match(fourth.body.error, /enlace/i);
    assert.ok(accessOf(four[2].patient.id).password_hash, 'conserva la que tenía');
    assert.equal(pw.verifyLogin(email, PASS).length >= 1, true);
    // el enlace las vuelve a unir en una sola y entonces se puede de nuevo
    pw.setPasswordForEmail(email, 'clave unificada larga 444', { via: 'enlace' });
    const again = await request(app).put('/portal-api/password')
        .set('Cookie', `nutri_pid=${portal.createSession(four[2].access.id)}`).send({ password: 'clave distinta tres 333', current: 'clave unificada larga 444' });
    assert.equal(again.status, 200);
});

test('R102-06: la misma clave creada por sesión en dos consultorios (hashes distintos) entra a los dos y ofrece elegir', async () => {
    const email = `igual${++n}@ejemplo.com`;
    const a = await enabled(email);
    const b = await enabled(email, sessionFor('admin'));
    for (const x of [a, b]) {
        const token = portal.createSession(x.access.id);
        const res = await request(app).put('/portal-api/password').set('Cookie', `nutri_pid=${token}`).send({ password: PASS });
        assert.equal(res.status, 200, JSON.stringify(res.body));
    }
    assert.notEqual(accessOf(a.patient.id).password_hash, accessOf(b.patient.id).password_hash, 'hashes distintos (sal distinta)');
    assert.equal(pw.verifyLogin(email, PASS).length, 2);
    const res = await login(email, PASS);
    assert.equal(cookieOf(res, 'nutri_pid'), null);
    const pick = cookieOf(res, 'nutri_pick');
    assert.ok(pick, 'ofrece elegir');
    const choices = await request(app).get('/portal-api/auth/choices').set('Cookie', pick);
    assert.equal(choices.body.data.choices.length, 2);
    // y sigue sin pasar de 3 verificaciones
    const spy = mock.method(crypto, 'scryptSync');
    pw.verifyLogin(email, PASS);
    const calls = spy.mock.calls.length;
    spy.mock.restore();
    assert.equal(calls, 3);
});
