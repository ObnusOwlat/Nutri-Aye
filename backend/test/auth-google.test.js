// Staff login with Google (admin, nutricionista, recepción): the same session as the password login, its own
// callback and cookie, the password switch per user, and an audit of every attempt. Google is simulated.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { db, admin } = require('./helpers');
const { app } = require('../server');
const auth = require('../src/repos/auth');
const googleOidc = require('../src/lib/google-oidc');

let nextProfile = null;
const fakeGoogle = {
    generateAuthUrl: ({ state, code_challenge: challenge }) => `https://accounts.google.test/o/oauth2/auth?state=${state}&code_challenge=${challenge}`,
    getToken: async ({ code }) => {
        if (code !== 'codigo-valido') throw new Error('invalid_grant');
        return { tokens: { id_token: 'id-token-simulado' } };
    },
    verifyIdToken: async () => ({ getPayload: () => nextProfile })
};
googleOidc.setClientForTests(fakeGoogle);

const cookieOf = (res, name) => {
    const found = (res.headers['set-cookie'] || []).find(c => c.startsWith(`${name}=`));
    return found ? found.split(';')[0] : null;
};

// Starts the staff login, then Google "returns" with the code
async function staffGoogleLogin(profile, { state: forcedState, cookie: forcedCookie } = {}) {
    nextProfile = profile;
    const start = await request(app).get('/api/auth/google');
    const oauthCookie = forcedCookie ?? cookieOf(start, 'nutri_staff_oauth');
    const state = forcedState ?? new URL(start.headers.location).searchParams.get('state');
    const callback = await request(app).get('/api/auth/google/callback').query({ code: 'codigo-valido', state }).set('Cookie', oauthCookie || '');
    return { callback, sessionCookie: cookieOf(callback, 'nutri_sid') };
}

let counter = 0;
// A staff user of the test consultorio with the password 'clave-segura-1'
function staffUser(role = 'admin') {
    const email = `personal${++counter}@gmail.com`; // Gmail: Google vouches for it
    const user = auth.createUser({ email, name: `Personal ${counter}`, password: 'clave-segura-1' });
    auth.addMembership(user.id, admin.orgId, role);
    return user;
}
const gmail = (user) => ({ sub: `sub-${user.id}`, email: user.email, email_verified: true });
const userRow = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
const cookieFor = (sid) => `nutri_sid=${sid}`;

test('entra con Google quien tiene cuenta activa: misma sesión que con la contraseña, y vincula el sub', async () => {
    const user = staffUser();
    const profile = gmail(user);
    const login = await staffGoogleLogin(profile);
    assert.equal(login.callback.status, 302);
    assert.equal(login.callback.headers.location, '/');
    assert.ok(login.sessionCookie, 'hay sesión del personal');
    const status = await request(app).get('/api/auth/status').set('Cookie', cookieFor(login.sessionCookie.split('=')[1]));
    assert.equal(status.body.data.authenticated, true);
    assert.equal(userRow(user.id).google_sub, profile.sub, 'el primer ingreso vincula el sub');
});

test('un correo que Google no avala, o no verificado, o sin cuenta, no entra; el motivo se dice', async () => {
    const user = staffUser();
    // A mailbox that is not Gmail and has no Workspace domain: Google does not vouch for it
    const outside = await staffGoogleLogin({ sub: 'x', email: 'externo@ejemplo.com', email_verified: true });
    assert.match(outside.callback.headers.location, /correo-no-verificable/);
    assert.equal(outside.sessionCookie, null);
    const unverified = await staffGoogleLogin({ sub: 'y', email: 'x@gmail.com', email_verified: false });
    assert.match(unverified.callback.headers.location, /email-no-verificado/);
    const stranger = await staffGoogleLogin({ sub: 'z', email: 'nadie@gmail.com', email_verified: true });
    assert.match(stranger.callback.headers.location, /no-habilitado/);
    assert.equal(stranger.sessionCookie, null);
});

test('la cuenta vinculada solo entra por el mismo sub; un sub de otra cuenta no se vincula', async () => {
    const user = staffUser();
    const profile = gmail(user);
    assert.ok((await staffGoogleLogin(profile)).sessionCookie);
    const other = await staffGoogleLogin({ ...profile, sub: 'otra-cuenta-de-google' });
    assert.match(other.callback.headers.location, /otra-cuenta/);
    assert.equal(other.sessionCookie, null);
});

test('un estado falso o la cookie del portal no sirven para entrar al personal', async () => {
    const user = staffUser();
    const forged = await staffGoogleLogin(gmail(user), { state: 'estado-inventado' });
    assert.match(forged.callback.headers.location, /sesion/);
    // The patient's portal cookie is not read by the staff callback
    const portalStart = await request(app).get('/portal-api/auth/google');
    const portalCookie = cookieOf(portalStart, 'nutri_oauth');
    const crossed = await staffGoogleLogin(gmail(user), { cookie: portalCookie });
    assert.match(crossed.callback.headers.location, /sesion/);
    assert.equal(crossed.sessionCookie, null);
});

test('una contraseña apagada no entra; la contraseña correcta lo dice; la incorrecta sigue igual', async () => {
    const user = staffUser();
    await staffGoogleLogin(gmail(user));              // vincula Google
    const off = await request(app).put(`/api/users/${user.id}/password-login`).set('Cookie', admin.cookie).send({ enabled: false });
    assert.equal(off.status, 200);
    const correct = await request(app).post('/api/auth/login').send({ email: user.email, password: 'clave-segura-1' });
    assert.equal(correct.status, 403);
    assert.equal(correct.body.code, 'GOOGLE_ONLY');
    const wrong = await request(app).post('/api/auth/login').send({ email: user.email, password: 'otra-clave-1' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.code, 'INVALID_CREDENTIALS');
});

test('no se puede apagar la contraseña sin Google vinculado; recepción no lo cambia', async () => {
    const user = staffUser();
    const blocked = await request(app).put(`/api/users/${user.id}/password-login`).set('Cookie', admin.cookie).send({ enabled: false });
    assert.equal(blocked.status, 409, 'si no, quedaría afuera');
    assert.equal(userRow(user.id).password_login, 1);
    const front = staffUser('recepcion');
    const frontCookie = cookieFor((await request(app).post('/api/auth/login').send({ email: front.email, password: 'clave-segura-1' })).headers['set-cookie'][0].split('=')[1].split(';')[0]);
    assert.equal((await request(app).put(`/api/users/${user.id}/password-login`).set('Cookie', frontCookie).send({ enabled: true })).status, 403);
});

test('cada usuario puede apagar su contraseña si ya vinculó Google, y volverla a prender', async () => {
    const user = staffUser();
    const session = (await staffGoogleLogin(gmail(user))).sessionCookie;
    const selfOff = await request(app).put('/api/auth/password-login').set('Cookie', cookieFor(session.split('=')[1])).send({ enabled: false });
    assert.equal(selfOff.status, 200);
    assert.equal(userRow(user.id).password_login, 0);
    const selfOn = await request(app).put('/api/auth/password-login').set('Cookie', cookieFor(session.split('=')[1])).send({ enabled: true });
    assert.equal(selfOn.status, 200);
    assert.equal(userRow(user.id).password_login, 1);
});

test('la auditoría registra el ingreso y cada rechazo con su motivo, sin datos de Google', async () => {
    const user = staffUser();
    await staffGoogleLogin({ sub: 'intruso', email: 'intruso@gmail.com', email_verified: true });  // no cuenta: rechazo
    await staffGoogleLogin(gmail(user));                                       // entra
    const rows = db.prepare("SELECT action, user_id, changes FROM audit_log WHERE action IN ('login_google', 'login_google_failed') ORDER BY rowid").all();
    const failed = rows.find(r => r.action === 'login_google_failed' && JSON.parse(r.changes).reason === 'no-habilitado');
    assert.ok(failed, 'el rechazo queda con su motivo');
    assert.ok(!JSON.stringify(rows).includes('intruso@gmail.com'), 'ningún dato de Google en la auditoría');
    assert.ok(rows.some(r => r.action === 'login_google' && r.user_id === user.id));
});

test('dos consultorios con el mismo usuario: entra al primero, como con la contraseña (el cambio es adentro)', async () => {
    const user = staffUser();
    const other = auth.createOrganization('Otro consultorio');
    auth.addMembership(user.id, other.id, 'admin');
    const res = await staffGoogleLogin(gmail(user));
    assert.equal(res.callback.headers.location, '/');
    assert.ok(res.sessionCookie, 'hay sesión');
    const me = await request(app).get('/api/auth/me').set('Cookie', cookieFor(res.sessionCookie.split('=')[1]));
    assert.equal(me.body.data.organization.id, admin.orgId, 'el primer consultorio de la lista');
});

test('una clave apagada con dos consultorios sigue entrando por Google (no queda afuera)', async () => {
    const user = staffUser();
    await staffGoogleLogin(gmail(user));
    await request(app).put(`/api/users/${user.id}/password-login`).set('Cookie', admin.cookie).send({ enabled: false });
    const other = auth.createOrganization('Otro consultorio 2');
    auth.addMembership(user.id, other.id, 'admin');
    const res = await staffGoogleLogin(gmail(user));
    assert.equal(res.callback.headers.location, '/');
    assert.ok(res.sessionCookie);
});

test('un sub que guarda una cuenta desactivada: no tira el proceso y dice que no está habilitado', async () => {
    const user = staffUser();
    const retired = staffUser();
    db.prepare('UPDATE users SET google_sub = ?, deactivated_at = ? WHERE id = ?').run('sub-compartido', new Date().toISOString(), retired.id);
    const res = await staffGoogleLogin({ sub: 'sub-compartido', email: user.email, email_verified: true });
    assert.match(res.callback.headers.location, /no-habilitado/);
    assert.equal(res.sessionCookie, null);
    assert.equal(userRow(user.id).google_sub, null, 'no vinculó el sub ajeno');
});

test('si el vínculo falla por cualquier motivo, vuelve al login con "google" y el servidor sigue', async () => {
    const user = staffUser();
    const real = auth.linkGoogle;
    auth.linkGoogle = () => { throw new Error('falla simulada'); };
    try {
        const res = await staffGoogleLogin(gmail(user));
        assert.equal(res.callback.status, 302);
        assert.match(res.callback.headers.location, /error=google/);
    } finally {
        auth.linkGoogle = real;
    }
    assert.equal((await request(app).get('/api/auth/status')).status, 200);
});

test('reset de clave del admin: vuelve a prender la contraseña para entrar con la temporal', async () => {
    const user = staffUser();
    await staffGoogleLogin(gmail(user));
    await request(app).put(`/api/users/${user.id}/password-login`).set('Cookie', admin.cookie).send({ enabled: false });
    const reset = await request(app).post(`/api/users/${user.id}/reset-password`).set('Cookie', admin.cookie);
    assert.equal(reset.status, 200);
    assert.equal(userRow(user.id).password_login, 1);
    const entry = await request(app).post('/api/auth/login').send({ email: user.email, password: reset.body.data.temporaryPassword });
    assert.equal(entry.status, 200);
});

test('entrar con Google cierra la sesión que el navegador tenía de otra cuenta', async () => {
    const before = staffUser();
    const session = (await request(app).post('/api/auth/login').send({ email: before.email, password: 'clave-segura-1' })).headers['set-cookie'][0].split('=')[1].split(';')[0];
    const user = staffUser();
    nextProfile = gmail(user);
    const start = await request(app).get('/api/auth/google');
    const oauth = cookieOf(start, 'nutri_staff_oauth');
    const state = new URL(start.headers.location).searchParams.get('state');
    const callback = await request(app).get('/api/auth/google/callback').query({ code: 'codigo-valido', state })
        .set('Cookie', `${oauth}; nutri_sid=${session}`);
    assert.ok(cookieOf(callback, 'nutri_sid'));
    const old = await request(app).get('/api/auth/status').set('Cookie', cookieFor(session));
    assert.equal(old.body.data.authenticated, false, 'la sesión anterior ya no sirve');
});

test('el estado del servidor dice si el botón de Google se muestra', async () => {
    const res = await request(app).get('/api/auth/status');
    assert.equal(res.body.data.googleLogin, true, 'con Google configurado (en la prueba, el simulado)');
});

test('"Mi cuenta" sabe si Google está vinculado y si la contraseña queda prendida', async () => {
    const user = staffUser();
    const session = (await staffGoogleLogin(gmail(user))).sessionCookie.split('=')[1];
    const before = await request(app).get('/api/auth/me').set('Cookie', cookieFor(session));
    assert.equal(before.body.data.user.googleLinked, true);
    assert.equal(before.body.data.user.passwordLogin, true);
    await request(app).put('/api/auth/password-login').set('Cookie', cookieFor(session)).send({ enabled: false });
    const after = await request(app).get('/api/auth/me').set('Cookie', cookieFor(session));
    assert.equal(after.body.data.user.passwordLogin, false);
    const unlinked = staffUser();
    const unlinkedSession = (await request(app).post('/api/auth/login').send({ email: unlinked.email, password: 'clave-segura-1' })).headers['set-cookie'][0].split('=')[1].split(';')[0];
    const plain = await request(app).get('/api/auth/me').set('Cookie', cookieFor(unlinkedSession));
    assert.equal(plain.body.data.user.googleLinked, false);
});

test('25 intentos de Google que no entran: el límite corta (los inicios exitosos no cuentan)', async () => {
    const statuses = [];
    for (let i = 0; i < 25; i++) {
        const res = await request(app).get('/api/auth/google/callback').query({ code: 'x', state: 'estado-falso' });
        statuses.push(res.status);
    }
    assert.ok(statuses.includes(429), `respuestas: ${statuses.join(',')}`);
    assert.equal(statuses[statuses.length - 1], 429);
});
