// Platform staff: their own login and cookie, and no way in for consultorio users (migration 31)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, sessionFor, db } = require('./helpers');
const auth = require('../src/repos/auth');
const platform = require('../src/repos/platform-auth');

let n = 0;
// A platform user with a session: returns the cookie header and the user
function platformSession(password = 'clave-segura-1') {
    const user = auth.createUser({ email: `plataforma${++n}@ejemplo.com`, name: 'Ariel', password });
    platform.addPlatformUser(user.id);
    const token = platform.createPlatformSession({ userId: user.id });
    return { cookie: `nutri_plat_sid=${token}`, user };
}

test('sin cookie de plataforma, /platform-api responde 401', async () => {
    const res = await request(app).get('/platform-api/orgs');
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'UNAUTHENTICATED');
});

test('un admin de consultorio no entra a plataforma, ni con su cookie de sesión', async () => {
    const admin = sessionFor('admin');
    const asSessionCookie = await request(app).get('/platform-api/orgs').set('Cookie', admin.cookie);
    assert.equal(asSessionCookie.status, 401);
    // Even if its token is copied into the platform cookie, it has no platform_users row
    const token = admin.cookie.split('=')[1];
    const asPlatformCookie = await request(app).get('/platform-api/orgs').set('Cookie', `nutri_plat_sid=${token}`);
    assert.equal(asPlatformCookie.status, 401);
});

test('login: clave incorrecta y usuario que no es de plataforma dan el mismo error', async () => {
    const { user } = platformSession('clave-de-plataforma-1');
    const wrong = await request(app).post('/platform-api/login').send({ email: user.email, password: 'mal-mal-mal' });
    assert.equal(wrong.status, 401);
    const notStaff = sessionFor('admin');
    const other = await request(app).post('/platform-api/login').send({ email: notStaff.email, password: 'clave-segura-1' });
    assert.equal(other.status, 401);
    assert.equal(other.body.error, wrong.body.error);
});

test('login del personal de plataforma: cookie propia y /me', async () => {
    const { user } = platformSession('clave-de-plataforma-2');
    const login = await request(app).post('/platform-api/login').send({ email: user.email, password: 'clave-de-plataforma-2' });
    assert.equal(login.status, 200);
    const cookie = login.headers['set-cookie'].find(c => c.startsWith('nutri_plat_sid='));
    assert.ok(cookie, 'sets its own cookie');
    assert.ok(!login.headers['set-cookie'].some(c => c.startsWith('nutri_sid=')), 'does not touch the consultorio cookie');
    const me = await request(app).get('/platform-api/me').set('Cookie', cookie.split(';')[0]);
    assert.equal(me.status, 200);
    assert.equal(me.body.data.user.email, user.email);
});

test('logout revoca la sesión de plataforma', async () => {
    const { cookie } = platformSession();
    assert.equal((await request(app).get('/platform-api/me').set('Cookie', cookie)).status, 200);
    await request(app).post('/platform-api/logout').set('Cookie', cookie);
    assert.equal((await request(app).get('/platform-api/me').set('Cookie', cookie)).status, 401);
});

test('desactivar al personal corta sus sesiones y su acceso', async () => {
    const { cookie, user } = platformSession();
    platform.deactivatePlatformUser(user.id);
    assert.equal((await request(app).get('/platform-api/me').set('Cookie', cookie)).status, 401);
});

test('POST /platform-api/staff: agrega una cuenta nueva y después puede entrar a plataforma', async () => {
    const boss = platformSession();
    const res = await request(app).post('/platform-api/staff').set('Cookie', boss.cookie)
        .send({ email: 'nuevo-plataforma@ejemplo.com', name: 'Nueva Persona', password: 'clave-nueva-123' });
    assert.equal(res.status, 201);
    const login = await request(app).post('/platform-api/login').send({ email: 'nuevo-plataforma@ejemplo.com', password: 'clave-nueva-123' });
    assert.equal(login.status, 200);
});

test('POST /platform-api/staff: el correo de una cuenta existente pide su clave y no la cambia', async () => {
    const boss = platformSession();
    const existing = sessionFor('admin'); // a consultorio account with its own password
    const bad = await request(app).post('/platform-api/staff').set('Cookie', boss.cookie)
        .send({ email: existing.email, name: 'x', password: 'otra-clave-123' });
    assert.equal(bad.status, 409);
    const ok = await request(app).post('/platform-api/staff').set('Cookie', boss.cookie)
        .send({ email: existing.email, name: 'x', password: 'clave-segura-1' });
    assert.equal(ok.status, 201);
    // Its consultorio login still works with the same password
    assert.ok(auth.checkCredentials(existing.email, 'clave-segura-1'));
});

test('POST /platform-api/staff: clave de menos de 8 caracteres se rechaza', async () => {
    const boss = platformSession();
    const res = await request(app).post('/platform-api/staff').set('Cookie', boss.cookie)
        .send({ email: 'corta@ejemplo.com', name: 'Corta', password: 'corta' });
    assert.equal(res.status, 400);
});

test('login de plataforma: un usuario solo-Google no entra con la clave, igual que en el consultorio', async () => {
    const { user } = platformSession('clave-de-plataforma-3');
    db.prepare('UPDATE users SET password_login = 0 WHERE id = ?').run(user.id);
    const res = await request(app).post('/platform-api/login').send({ email: user.email, password: 'clave-de-plataforma-3' });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'GOOGLE_ONLY');
});
