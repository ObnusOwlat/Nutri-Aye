// Cuentas entre consultorios (H-01 a H-04, S-01, S-12, H-11 de la auditoría de seguridad).
// Una cuenta es global: un admin de un consultorio no puede tomarla, cambiarle la clave ni entrar a plataforma.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { api, app, db, sessionFor, seedNutrients, createIngredient } = require('./helpers');
const auth = require('../src/repos/auth');
const platform = require('../src/repos/platform-auth');

const cookie = (res, name) => (res.headers['set-cookie'] || []).find(c => c.startsWith(`${name}=`))?.split(';')[0];
const consultorioSeguro = () => sessionFor('admin');

// Usuario de plataforma: cuenta global + alta en plataforma. Devuelve su correo y clave.
function staff(email, password = 'clave-plataforma-1', { mustChange = false } = {}) {
    const user = auth.createUser({ email, name: 'Plataforma', password, mustChangePassword: mustChange });
    platform.addPlatformUser(user.id);
    return { user, email, password };
}

async function loginPlataforma(email, password) {
    const res = await request(app).post('/platform-api/login').send({ email, password });
    return { res, cookie: cookie(res, 'nutri_plat_sid') };
}

const orgsEnPlataforma = (c) => request(app).get('/platform-api/orgs').set('Cookie', c);

// ---------- H-01 / S-01: un admin no toma la cuenta de otro consultorio ----------

test('H-01: agregar por correo una cuenta de otro consultorio da 409, sin datos de la persona ni membresía nueva', async () => {
    const A = consultorioSeguro();
    const B = consultorioSeguro();
    const membresiasAntes = auth.membershipsOf(B.userId).length;
    const res = await api(A).post('/api/users').send({ name: 'x', email: B.email, role: 'recepcion' });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'CUENTA_EXISTENTE');
    assert.doesNotMatch(JSON.stringify(res.body), /lastLoginAt|temporaryPassword|"id"|"name"/, 'no devuelve datos de la persona');
    assert.equal(auth.membershipsOf(B.userId).length, membresiasAntes, 'no se agrega membresía');
});

test('H-01: reiniciar la clave de una cuenta que está en otro consultorio da 403; la clave original sigue valiendo', async () => {
    const A = consultorioSeguro();
    const B = consultorioSeguro();
    // Membresía previa a la regla (datos ya existentes): A ve a esa persona, pero la cuenta también está en B
    auth.addMembership(B.userId, A.orgId, 'recepcion');
    const res = await api(A).post(`/api/users/${B.userId}/reset-password`);
    assert.equal(res.status, 403);
    assert.equal(res.body.data, undefined, 'no entrega ninguna clave temporal');
    const login = await request(app).post('/api/auth/login').send({ email: B.email, password: 'clave-segura-1' });
    assert.equal(login.status, 200);
});

test('H-01: el nombre de una cuenta compartida no se cambia desde un consultorio', async () => {
    const A = consultorioSeguro();
    const B = sessionFor('admin');
    const otroConsultorio = sessionFor('recepcion');
    auth.addMembership(B.userId, otroConsultorio.orgId, 'recepcion');
    const res = await api(A).put(`/api/users/${B.userId}`).send({ name: 'Nombre cambiado' });
    assert.equal(res.status, 404, 'A no es miembro de B: no se la encuentra');
    const mismo = await api(sessionFor('admin', B.orgId)).put(`/api/users/${B.userId}`).send({ name: 'Nombre cambiado' });
    assert.equal(mismo.status, 403, 'el admin de B no puede cambiar el nombre global si la cuenta también está en otro consultorio');
});

// ---------- H-02: un admin de consultorio no entra a plataforma ----------

test('H-02: el correo de plataforma no se agrega desde un consultorio y su clave no se reinicia desde ahí', async () => {
    const A = consultorioSeguro();
    const p = staff('dueno-plataforma@ejemplo.com');
    const add = await api(A).post('/api/users').send({ name: 'x', email: p.email, role: 'admin' });
    assert.equal(add.status, 409);
    auth.addMembership(p.user.id, A.orgId, 'admin'); // membresía previa a la regla: la cuenta también es de plataforma
    const reset = await api(A).post(`/api/users/${p.user.id}/reset-password`);
    assert.equal(reset.status, 403);
    const { res, cookie: c } = await loginPlataforma(p.email, p.password);
    assert.equal(res.status, 200, 'la clave original de plataforma sigue valiendo');
    assert.equal((await orgsEnPlataforma(c)).status, 200);
});

// ---------- H-03: plataforma no agrega una cuenta existente en silencio ----------

test('H-03: plataforma, correo ya existente sin confirmar: 409 con los consultorios donde está, y no crea el consultorio', async () => {
    const admin = staff('admin-plataforma@ejemplo.com');
    const { cookie: c } = await loginPlataforma(admin.email, admin.password);
    const existente = consultorioSeguro();
    const orgsAntes = db.prepare('SELECT COUNT(*) AS n FROM organizations').get().n;
    const res = await request(app).post('/platform-api/orgs').set('Cookie', c)
        .send({ name: 'Consultorio Nuevo', contactEmail: existente.email, contactPhone: '0981000000' });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'CUENTA_EXISTENTE');
    assert.ok(Array.isArray(res.body.details.consultorios) && res.body.details.consultorios.length === 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM organizations').get().n, orgsAntes, 'el consultorio no se creó');
});

test('H-03: con confirmación, una cuenta que nunca cambió la clave temporal recibe una nueva y pierde sus sesiones', async () => {
    const admin = staff('admin-plataforma-2@ejemplo.com');
    const { cookie: c } = await loginPlataforma(admin.email, admin.password);
    const preparada = consultorioSeguro();
    // Quien la preparó tiene una clave temporal sin cambiar y una sesión abierta
    auth.setPassword(preparada.userId, 'temporal-del-atacante', { mustChange: true });
    const sesionDelAtacante = auth.createSession({ userId: preparada.userId, orgId: preparada.orgId });
    const res = await request(app).post('/platform-api/orgs').set('Cookie', c)
        .send({ name: 'Consultorio Nuevo', contactEmail: preparada.email, contactPhone: '0981000000', confirmarCuenta: true });
    assert.equal(res.status, 201);
    assert.ok(res.body.data.temporaryPassword, 'se genera una clave temporal nueva para plataforma');
    const viejaClave = await request(app).post('/api/auth/login').send({ email: preparada.email, password: 'temporal-del-atacante' });
    assert.equal(viejaClave.status, 401, 'la clave que había puesto quien la preparó ya no entra');
    assert.equal((await api({ cookie: `nutri_sid=${sesionDelAtacante}` }).get('/api/auth/me')).status, 401, 'su sesión se cerró');
});

test('H-03: con confirmación, una cuenta ya en uso se agrega sin tocar su clave', async () => {
    const admin = staff('admin-plataforma-3@ejemplo.com');
    const { cookie: c } = await loginPlataforma(admin.email, admin.password);
    const profesional = consultorioSeguro();
    const res = await request(app).post('/platform-api/orgs').set('Cookie', c)
        .send({ name: 'Consultorio Dos', contactEmail: profesional.email, contactPhone: '0981000000', confirmarCuenta: true });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.temporaryPassword ?? null, null, 'sin clave nueva');
    const login = await request(app).post('/api/auth/login').send({ email: profesional.email, password: 'clave-segura-1' });
    assert.equal(login.status, 200, 'su clave de siempre sigue valiendo');
    assert.equal(auth.membershipsOf(profesional.userId).length, 2, 'ahora está en los dos consultorios');
});

// ---------- H-11 y S-12: clave temporal en plataforma y cierre de sesiones ----------

test('H-11: con clave temporal, plataforma no deja hacer nada salvo cambiarla', async () => {
    const p = staff('plataforma-temporal@ejemplo.com', 'temporal-plataforma-1', { mustChange: true });
    const { res, cookie: c } = await loginPlataforma(p.email, p.password);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.mustChangePassword, true);
    const bloqueado = await orgsEnPlataforma(c);
    assert.equal(bloqueado.status, 403);
    assert.equal(bloqueado.body.code, 'PASSWORD_CHANGE_REQUIRED');
    const cambio = await request(app).post('/platform-api/password').set('Cookie', c)
        .send({ currentPassword: 'temporal-plataforma-1', newPassword: 'clave-nueva-plataforma-2' });
    assert.equal(cambio.status, 200);
    const nuevo = await loginPlataforma(p.email, 'clave-nueva-plataforma-2');
    assert.equal(nuevo.res.status, 200);
    assert.equal(nuevo.res.body.data.mustChangePassword, false);
});

test('S-12: cambiar o reiniciar la clave cierra también las sesiones de plataforma de esa cuenta', async () => {
    const p = staff('plataforma-sesiones@ejemplo.com');
    const { cookie: c } = await loginPlataforma(p.email, p.password);
    assert.equal((await orgsEnPlataforma(c)).status, 200);
    auth.setPassword(p.user.id, 'otra-clave-plataforma-3');
    assert.equal((await orgsEnPlataforma(c)).status, 401, 'la sesión de plataforma se cerró al cambiar la clave');
});

// ---------- H-04: alimentos de otro consultorio y desactivados no aparecen en el nutriente ----------

test('H-04: GET /api/nutrients/:id/ingredients solo muestra alimentos compartidos o propios, nunca desactivados ni ajenos', async () => {
    seedNutrients();
    const A = consultorioSeguro();
    const B = consultorioSeguro();
    const propio = await createIngredient({ name: 'Propio de A', kcalPer100g: 100 }, A);
    const ajeno = await createIngredient({ name: 'Ajeno de B', kcalPer100g: 100 }, B);
    const desactivado = await createIngredient({ name: 'Desactivado de A', kcalPer100g: 100 }, A);
    const hierroEn = (id) => db.prepare('INSERT OR REPLACE INTO ingredient_nutrients (ingredient_id, nutrient_id, amount) VALUES (?, 1089, 5)').run(id);
    [propio, ajeno, desactivado].forEach(i => hierroEn(i.id));
    db.prepare('UPDATE ingredients SET deactivated_at = ? WHERE id = ?').run(new Date().toISOString(), desactivado.id);
    const res = await api(A).get('/api/nutrients/1089/ingredients?limit=100');
    assert.equal(res.status, 200);
    const nombres = res.body.data.map(i => i.name);
    assert.ok(nombres.includes('Propio de A'), 'el alimento propio sí aparece');
    assert.ok(!nombres.includes('Ajeno de B'), 'el alimento de otro consultorio no aparece');
    assert.ok(!nombres.includes('Desactivado de A'), 'el alimento desactivado no aparece');
});

// ---------- Casos legítimos que tienen que seguir funcionando ----------

test('legítimo: dar de alta un correo nuevo sigue entregando la clave temporal una vez', async () => {
    const A = consultorioSeguro();
    const res = await api(A).post('/api/users').send({ name: 'Nueva Persona', email: 'nueva.persona@ejemplo.com', role: 'nutricionista' });
    assert.equal(res.status, 201);
    assert.ok(res.body.data.temporaryPassword);
});

test('legítimo: reiniciar la clave de una cuenta que está solo en este consultorio funciona', async () => {
    const A = consultorioSeguro();
    const empleado = sessionFor('recepcion', A.orgId);
    const res = await api(A).post(`/api/users/${empleado.userId}/reset-password`);
    assert.equal(res.status, 200);
    assert.ok(res.body.data.temporaryPassword);
});

test('legítimo: una persona desactivada en este consultorio vuelve con el mismo correo', async () => {
    const A = consultorioSeguro();
    const empleado = sessionFor('recepcion', A.orgId);
    await api(A).post(`/api/users/${empleado.userId}/deactivate`);
    const res = await api(A).post('/api/users').send({ name: 'x', email: empleado.email, role: 'nutricionista' });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.reactivada, true);
});

test('legítimo: una persona ya activa en este consultorio sigue dando 409 (sin datos)', async () => {
    const A = consultorioSeguro();
    const empleado = sessionFor('recepcion', A.orgId);
    const res = await api(A).post('/api/users').send({ name: 'x', email: empleado.email, role: 'recepcion' });
    assert.equal(res.status, 409);
    assert.doesNotMatch(JSON.stringify(res.body), /lastLoginAt|temporaryPassword/);
});
