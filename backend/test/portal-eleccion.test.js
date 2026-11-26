// H-06: un correo de paciente habilitado en dos consultorios. Después de Google la persona elige a cuál entrar;
// la nutricionista no se entera de nada; nada cruza de un consultorio a otro.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { db, api, admin, sessionFor } = require('./helpers');
const { app, cookieOf, googleLogin, patientWithWeek } = require('./portal-helpers');

let n = 0;
const SUB = 'sub-doble';

// Two consultorios that enabled the same email (neither of them knows about the other)
async function twoConsultorios(email = `doble${++n}@ejemplo.com`) {
    const first = await patientWithWeek({ firstName: 'Ana' });
    const other = sessionFor('admin');
    const second = await patientWithWeek({ firstName: 'Anita' }, other);
    const putA = await api().put(`/api/patients/${first.patient.id}/portal`).send({ googleEmail: email });
    const putB = await api(other).put(`/api/patients/${second.patient.id}/portal`).send({ googleEmail: email });
    return { first, second, other, putA, putB, email };
}
const accessOf = (patientId) => db.prepare('SELECT * FROM patient_portal_access WHERE patient_id = ?').get(patientId);
const pick = (cookie) => ({
    get: () => request(app).get('/portal-api/auth/choices').set('Cookie', cookie || ''),
    choose: (accessId) => request(app).post('/portal-api/auth/choose').set('Cookie', cookie || '').send({ accessId })
});

test('con el correo en dos consultorios, Google lleva a elegir: no hay sesión todavía y no se vincula nada', async () => {
    const { first, second, email: EMAIL } = await twoConsultorios();
    const login = await googleLogin({ sub: SUB, email: EMAIL, email_verified: true, hd: 'ejemplo.com' });
    assert.match(login.callback.headers.location, /\/portal\/\?elegir=1/);
    assert.equal(login.portalCookie, null, 'todavía sin sesión');
    assert.ok(cookieOf(login.callback, 'nutri_pick'), 'la espera viaja en su propia cookie');
    for (const { patient } of [first, second]) {
        assert.equal(accessOf(patient.id).google_sub, null, 'ningún acceso se vincula antes de elegir');
        assert.equal(accessOf(patient.id).last_login_at, null);
    }
});

test('la lista tiene el consultorio y el nombre de pila de cada acceso, y nada más', async () => {
    const { first, second, email: EMAIL } = await twoConsultorios();
    const { callback } = await googleLogin({ sub: SUB, email: EMAIL, email_verified: true, hd: 'ejemplo.com' });
    const choices = await pick(cookieOf(callback, 'nutri_pick')).get();
    assert.equal(choices.status, 200);
    const list = choices.body.data.choices;
    assert.equal(list.length, 2);
    assert.deepEqual(list.map(c => c.firstName).sort(), ['Ana', 'Anita']);
    assert.ok(list.every(c => c.orgName && c.accessId));
    const text = JSON.stringify(choices.body);
    for (const secret of [EMAIL, SUB, first.patient.id, second.patient.id]) assert.ok(!text.includes(secret), `no debe mostrar ${secret}`);
});

test('elegir un consultorio crea la sesión de ese acceso, vincula solo ese y deja el otro intacto', async () => {
    const { first, second, email: EMAIL } = await twoConsultorios();
    const { callback } = await googleLogin({ sub: SUB, email: EMAIL, email_verified: true, hd: 'ejemplo.com' });
    const cookie = cookieOf(callback, 'nutri_pick');
    const chosen = await pick(cookie).choose(accessOf(first.patient.id).id);
    assert.equal(chosen.status, 200);
    const portalCookie = cookieOf(chosen, 'nutri_pid');
    assert.ok(portalCookie);
    const session = await request(app).get('/portal-api/session').set('Cookie', portalCookie);
    assert.equal(session.body.data.firstName, 'Ana');
    assert.equal(accessOf(first.patient.id).google_sub, SUB);
    assert.ok(accessOf(first.patient.id).last_login_at);
    assert.equal(accessOf(second.patient.id).google_sub, null, 'el otro consultorio no se entera');
    assert.equal(accessOf(second.patient.id).last_login_at, null);
});

test('la espera sirve una sola vez', async () => {
    const { first, email: EMAIL } = await twoConsultorios();
    const { callback } = await googleLogin({ sub: SUB, email: EMAIL, email_verified: true, hd: 'ejemplo.com' });
    const cookie = cookieOf(callback, 'nutri_pick');
    assert.equal((await pick(cookie).choose(accessOf(first.patient.id).id)).status, 200);
    assert.equal((await pick(cookie).choose(accessOf(first.patient.id).id)).status, 401);
    assert.equal((await pick(cookie).get()).status, 401);
});

test('sin cookie de espera, o con una vencida, no se lista ni se elige', async () => {
    const { first, email: EMAIL } = await twoConsultorios();
    assert.equal((await pick(null).get()).status, 401);
    assert.equal((await pick(null).choose(accessOf(first.patient.id).id)).status, 401);
    const { callback } = await googleLogin({ sub: SUB, email: EMAIL, email_verified: true, hd: 'ejemplo.com' });
    require('../src/repos/portal-choice').expireAll();
    const cookie = cookieOf(callback, 'nutri_pick');
    assert.equal((await pick(cookie).get()).status, 401);
    assert.equal((await pick(cookie).choose(accessOf(first.patient.id).id)).status, 401);
});

test('solo se puede elegir un acceso de la lista: el de otro correo o de otra persona se rechaza', async () => {
    const { first, email: EMAIL } = await twoConsultorios();
    const stranger = await patientWithWeek({ firstName: 'Otra' });
    await api().put(`/api/patients/${stranger.patient.id}/portal`).send({ googleEmail: 'otra-persona@ejemplo.com' });
    const { callback } = await googleLogin({ sub: SUB, email: EMAIL, email_verified: true, hd: 'ejemplo.com' });
    const cookie = cookieOf(callback, 'nutri_pick');
    const refused = await pick(cookie).choose(accessOf(stranger.patient.id).id);
    assert.equal(refused.status, 403);
    assert.equal(cookieOf(refused, 'nutri_pid'), null);
    assert.equal(accessOf(stranger.patient.id).google_sub, null);
    assert.equal((await pick(cookie).choose(accessOf(first.patient.id).id)).status, 200, 'la espera sigue sirviendo para lo suyo');
});

test('tras 5 intentos fuera de la lista la espera se anula', async () => {
    const { first, email: EMAIL } = await twoConsultorios();
    const { callback } = await googleLogin({ sub: SUB, email: EMAIL, email_verified: true, hd: 'ejemplo.com' });
    const cookie = cookieOf(callback, 'nutri_pick');
    for (let i = 0; i < 5; i++) assert.equal((await pick(cookie).choose(`no-existe-${i}`)).status, 403);
    assert.equal((await pick(cookie).choose(accessOf(first.patient.id).id)).status, 401, 'ya no sirve');
});

test('un acceso ligado a otra cuenta de Google no aparece: queda un solo candidato y entra directo', async () => {
    const { first, second, email: EMAIL } = await twoConsultorios();
    db.prepare('UPDATE patient_portal_access SET google_sub = ? WHERE patient_id = ?').run('sub-de-otra-persona', second.patient.id);
    const login = await googleLogin({ sub: SUB, email: EMAIL, email_verified: true, hd: 'ejemplo.com' });
    assert.ok(login.portalCookie, 'entra directo al único que puede reclamar');
    const session = await request(app).get('/portal-api/session').set('Cookie', login.portalCookie);
    assert.equal(session.body.data.firstName, 'Ana');
    assert.equal(accessOf(first.patient.id).google_sub, SUB);
});

test('si ninguno se puede reclamar: otra-cuenta (ligados a otra) o correo-no-verificable (sin respaldo de Google)', async () => {
    const { first, second } = await twoConsultorios('empresa-doble@ejemplo.com');
    const sinRespaldo = await googleLogin({ sub: 'sub-x', email: 'empresa-doble@ejemplo.com', email_verified: true });
    assert.match(sinRespaldo.callback.headers.location, /correo-no-verificable/);
    for (const { patient } of [first, second]) db.prepare('UPDATE patient_portal_access SET google_sub = ? WHERE patient_id = ?').run('sub-de-otro', patient.id);
    const otra = await googleLogin({ sub: 'sub-x', email: 'empresa-doble@ejemplo.com', email_verified: true, hd: 'ejemplo.com' });
    assert.match(otra.callback.headers.location, /otra-cuenta/);
});

test('la nutricionista no ve ningún aviso: habilitar un correo que ya está en otro consultorio responde igual que siempre', async () => {
    const solo = await patientWithWeek({ firstName: 'Sola' });
    const putSolo = await api().put(`/api/patients/${solo.patient.id}/portal`).send({ googleEmail: 'unico@ejemplo.com' });
    const { first, second, other, putA, putB } = await twoConsultorios();
    assert.equal(putA.status, 200);
    assert.equal(putB.status, 200);
    assert.deepEqual(Object.keys(putB.body), Object.keys(putSolo.body));
    assert.deepEqual(Object.keys(putB.body.data), Object.keys(putSolo.body.data));
    const view = await api(other).get(`/api/patients/${second.patient.id}/portal`);
    const text = JSON.stringify([putB.body, view.body]);
    assert.ok(!/otro consultorio|varios|duplic|ya (est|tien)/i.test(text), 'ningún aviso');
    assert.ok(!text.includes(first.patient.id));
    // Ni siquiera el historial de B habla de A
    const rows = db.prepare('SELECT changes FROM audit_log WHERE org_id = ?').all(other.orgId).map(r => r.changes || '').join(' ');
    assert.ok(!rows.includes(admin.orgId) && !rows.includes(first.patient.id));
});

// Lo que ve el admin de un consultorio: la actividad, el historial del paciente y el acceso al portal
async function whatTheAdminSees(session, patientId) {
    const activity = (await api(session).get('/api/activity?limit=200')).body;
    const history = (await api(session).get(`/api/patients/${patientId}/history?limit=200`)).body;
    const access = (await api(session).get(`/api/patients/${patientId}/portal`)).body;
    return { activity, history, access };
}
const shapeOf = (value) => JSON.stringify(value, (key, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, typeof v[k] === 'object' ? v[k] : typeof v[k]])) : v));
const actionsOf = (body) => (body.data || []).map(r => `${r.action}:${r.entity}`).sort();

test('el admin ve lo mismo tras un ingreso con un acceso que tras elegir entre dos: mismas entradas, mismos campos (H-06)', async () => {
    // Control: un paciente con un solo acceso entra con Google
    const solo = await patientWithWeek({ firstName: 'Control' });
    await api().put(`/api/patients/${solo.patient.id}/portal`).send({ googleEmail: 'control@ejemplo.com' });
    assert.ok((await googleLogin({ sub: 'sub-control', email: 'control@ejemplo.com', email_verified: true, hd: 'ejemplo.com' })).portalCookie);
    const control = await whatTheAdminSees(admin, solo.patient.id);

    // Dos accesos: la persona elige el primero
    const { first, second, other, email } = await twoConsultorios();
    const { callback } = await googleLogin({ sub: SUB, email, email_verified: true, hd: 'ejemplo.com' });
    await pick(cookieOf(callback, 'nutri_pick')).choose(accessOf(first.patient.id).id);
    const chosen = await whatTheAdminSees(admin, first.patient.id);

    assert.deepEqual(actionsOf(chosen.activity).filter(a => /login|choice/.test(a)), actionsOf(control.activity).filter(a => /login|choice/.test(a)), 'mismas entradas de ingreso');
    assert.deepEqual(actionsOf(chosen.history), actionsOf(control.history), 'mismo historial del paciente');
    const flat = JSON.stringify([chosen.activity, chosen.history]);
    assert.ok(!/candidatos|elecc|choice|elegir/i.test(flat), 'ninguna huella de la elección en el consultorio elegido');
    assert.equal(shapeOf(chosen.access), shapeOf(control.access), 'mismos campos en /portal');
    assert.equal(chosen.access.data.access.linked, true);
    assert.ok(chosen.access.data.access.lastLoginAt, 'último ingreso, como siempre');

    // El otro consultorio: no pasó nada (ni historial ni último ingreso)
    const untouched = await whatTheAdminSees(other, second.patient.id);
    assert.ok(!/login|choice/.test(actionsOf(untouched.activity).join()), 'nada en el otro consultorio');
    assert.equal(untouched.access.data.access.linked, false);
    assert.equal(untouched.access.data.access.lastLoginAt, null);
    // En ninguna tabla de historial quedan datos que unan al paciente con el otro consultorio
    const rows = db.prepare('SELECT * FROM audit_log').all().filter(r => /candidatos|login_choice$/.test(`${r.action} ${r.changes}`));
    assert.equal(rows.filter(r => r.action === 'login_choice').length, 0);
});

test('un login con un solo consultorio sigue entrando directo y no escribe en el historial', async () => {
    const { patient } = await patientWithWeek({ firstName: 'Uno' });
    await api().put(`/api/patients/${patient.id}/portal`).send({ googleEmail: 'uno@ejemplo.com' });
    const login = await googleLogin({ sub: 'sub-uno', email: 'uno@ejemplo.com', email_verified: true, hd: 'ejemplo.com' });
    assert.ok(login.portalCookie);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'login_choice' AND patient_id = ?").get(patient.id).n, 0);
});

test('elegir fuera de lista queda registrado sin consultorio; y hay un límite de intentos por IP', async () => {
    const { email: EMAIL } = await twoConsultorios();
    const { callback } = await googleLogin({ sub: SUB, email: EMAIL, email_verified: true, hd: 'ejemplo.com' });
    const before = db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'login_choice_failed'").get().n;
    await pick(cookieOf(callback, 'nutri_pick')).choose('no-existe');
    const failed = db.prepare("SELECT org_id, patient_id, changes FROM audit_log WHERE action = 'login_choice_failed' ORDER BY rowid DESC").all();
    assert.equal(failed.length, before + 1);
    assert.equal(failed[0].org_id, null);
    assert.equal(failed[0].patient_id, null);
    // 20 fallos por IP cada 15 minutos (como el login): el siguiente da 429
    let last;
    for (let i = 0; i < 25; i++) last = await pick(null).choose('x');
    assert.equal(last.status, 429);
});
