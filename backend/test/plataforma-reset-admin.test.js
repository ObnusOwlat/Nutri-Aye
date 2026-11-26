// H-07: el admin único de un consultorio que olvidó su clave. Plataforma, verificando por el teléfono del alta,
// le da una clave temporal que se muestra una sola vez. Sin envío de correo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, db } = require('./helpers');
const auth = require('../src/repos/auth');
const platform = require('../src/repos/platform-auth');
const subs = require('../src/repos/subscriptions');

let n = 0;
const PHONE = '+595 981 123 456';

function platformSession() {
    const user = auth.createUser({ email: `plataforma${++n}@ejemplo.com`, name: 'Ariel Plataforma', password: 'clave-segura-1' });
    platform.addPlatformUser(user.id);
    return { cookie: `nutri_plat_sid=${platform.createPlatformSession({ userId: user.id })}`, user };
}
// A consultorio with one admin (password known), its trial contact and a session of that admin
function consultorio({ phone = PHONE, admins = 1 } = {}) {
    const org = auth.createOrganization(`Consultorio ${++n}`);
    const members = [];
    for (let i = 0; i < admins; i++) {
        const user = auth.createUser({ email: `admin${++n}@ejemplo.com`, name: `Admin ${n}`, password: 'clave-vieja-1' });
        auth.addMembership(user.id, org.id, 'admin');
        members.push(user);
    }
    if (phone) subs.startTrial(org.id, { contactEmail: members[0].email, contactPhone: phone }, null);
    const sessionOf = (user) => `nutri_sid=${auth.createSession({ userId: user.id, orgId: org.id })}`;
    return { org, admin: members[0], members, sessionOf };
}
const reset = (cookie, orgId, body = { phone: PHONE }) => request(app).post(`/platform-api/orgs/${orgId}/reset-admin-password`).set('Cookie', cookie || '').send(body);
const loginWith = (email, password) => request(app).post('/api/auth/login').send({ email, password });
const historyOf = (orgId) => db.prepare('SELECT * FROM audit_log WHERE org_id = ?').all(orgId);

test('plataforma resetea la clave del admin único: clave temporal una vez, sesiones cerradas, debe cambiarla', async () => {
    const { org, admin, sessionOf } = consultorio();
    const oldSession = sessionOf(admin);
    const { cookie } = platformSession();
    const res = await reset(cookie, org.id);
    assert.equal(res.status, 200);
    assert.match(res.body.data.temporaryPassword, /^[A-Za-z0-9]{12}$/);
    assert.equal(res.body.data.email, admin.email);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal((await loginWith(admin.email, 'clave-vieja-1')).status, 401, 'la vieja ya no sirve');
    assert.equal((await loginWith(admin.email, res.body.data.temporaryPassword)).status, 200, 'la temporal sí');
    assert.equal((await request(app).get('/api/auth/me').set('Cookie', oldSession)).status, 401, 'sus sesiones se cerraron');
    assert.equal(auth.getUser(admin.id).must_change_password, 1, 'tiene que cambiarla al entrar');
});

test('historial del consultorio: password_reset hecho por plataforma, sin la clave', async () => {
    const { org, admin } = consultorio();
    const { cookie, user } = platformSession();
    const res = await reset(cookie, org.id);
    const rows = historyOf(org.id).filter(r => r.action === 'password_reset');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].user_id, user.id);
    assert.equal(rows[0].entity, 'user');
    assert.equal(rows[0].entity_id, admin.id);
    assert.deepEqual(JSON.parse(rows[0].changes), { via: [null, 'plataforma'] });
    assert.ok(!JSON.stringify(rows).includes(res.body.data.temporaryPassword));
});

test('sin sesión de plataforma no se puede; un admin del consultorio tampoco', async () => {
    const { org, admin, sessionOf } = consultorio();
    assert.equal((await reset(null, org.id)).status, 401);
    assert.equal((await reset(sessionOf(admin), org.id)).status, 401);
    assert.equal((await loginWith(admin.email, 'clave-vieja-1')).status, 200, 'nada cambió');
});

test('con un teléfono que no es el del alta: 403, nada cambia y queda anotado sin consultorio', async () => {
    const { org, admin } = consultorio();
    const { cookie, user } = platformSession();
    const res = await reset(cookie, org.id, { phone: '0971 000 111' });
    assert.equal(res.status, 403);
    assert.equal((await loginWith(admin.email, 'clave-vieja-1')).status, 200);
    assert.equal(historyOf(org.id).filter(r => /password_reset/.test(r.action)).length, 0, 'el consultorio no ve el intento');
    const denied = db.prepare("SELECT * FROM audit_log WHERE action = 'password_reset_denied' AND user_id = ?").all(user.id);
    assert.equal(denied.length, 1);
    assert.equal(denied[0].org_id, null);
    assert.equal(JSON.parse(denied[0].changes).reason, 'telefono');
});

test('el teléfono se compara por los dígitos: con +595, espacios o el 0 inicial es el mismo', async () => {
    const { cookie } = platformSession();
    for (const typed of ['0981123456', '595981123456', '(0981) 123-456']) {
        const { org } = consultorio();
        assert.equal((await reset(cookie, org.id, { phone: typed })).status, 200, typed);
    }
    const { org } = consultorio();
    assert.equal((await reset(cookie, org.id, { phone: '123456' })).status, 403, 'pocos dígitos no alcanzan');
    assert.equal((await reset(cookie, org.id, {})).status, 400, 'sin teléfono');
});

test('si el consultorio tiene otro admin activo, lo resetea él: 409 y nada cambia', async () => {
    const { org, admin } = consultorio({ admins: 2 });
    const { cookie } = platformSession();
    assert.equal((await reset(cookie, org.id)).status, 409);
    assert.equal((await loginWith(admin.email, 'clave-vieja-1')).status, 200);
});

test('un admin desactivado no cuenta: queda un solo admin activo y se puede', async () => {
    const { org, admin, members } = consultorio({ admins: 2 });
    db.prepare('UPDATE memberships SET deactivated_at = ? WHERE org_id = ? AND user_id = ?').run(new Date().toISOString(), org.id, members[1].id);
    const { cookie } = platformSession();
    const res = await reset(cookie, org.id);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.email, admin.email);
});

test('una cuenta que está también en otro consultorio no se toca, y el mensaje no dice por qué ni dónde', async () => {
    const { org, admin } = consultorio();
    const otro = auth.createOrganization('Consultorio Reservado XYZ');
    auth.addMembership(admin.id, otro.id, 'nutricionista');
    const { cookie } = platformSession();
    const res = await reset(cookie, org.id);
    assert.equal(res.status, 403);
    assert.ok(!/XYZ|otro|consultorio/i.test(JSON.stringify(res.body)), JSON.stringify(res.body));
    assert.equal((await loginWith(admin.email, 'clave-vieja-1')).status, 200, 'su clave sigue igual');
    for (const id of [org.id, otro.id]) assert.equal(historyOf(id).filter(r => /password_reset/.test(r.action)).length, 0, 'ningún historial menciona el intento');
});

test('una cuenta de plataforma no se resetea por esta vía', async () => {
    const { org, admin } = consultorio();
    platform.addPlatformUser(admin.id);
    const { cookie } = platformSession();
    assert.equal((await reset(cookie, org.id)).status, 403);
    assert.equal((await loginWith(admin.email, 'clave-vieja-1')).status, 200);
});

test('sin teléfono en el alta no hay con qué verificar: 409; consultorio que no existe: 404', async () => {
    const { org, admin } = consultorio({ phone: null });
    const { cookie } = platformSession();
    assert.equal((await reset(cookie, org.id)).status, 409);
    assert.equal((await loginWith(admin.email, 'clave-vieja-1')).status, 200);
    assert.equal((await reset(cookie, 'no-existe')).status, 404);
});

test('límite: 10 intentos por cuenta de plataforma cada 15 minutos', async () => {
    const { cookie } = platformSession();
    const { org } = consultorio();
    let last;
    for (let i = 0; i < 12; i++) last = await reset(cookie, org.id, { phone: '0971 000 111' });
    assert.equal(last.status, 429);
    const other = platformSession();
    assert.notEqual((await reset(other.cookie, org.id, { phone: '0971 000 111' })).status, 429, 'es por cuenta, no global');
});
