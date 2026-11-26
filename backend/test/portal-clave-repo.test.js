// Clave del paciente, paso 1: migración 35 y repositorio (hash por acceso, enlaces de un solo uso, borrado de credenciales).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, api, admin, sessionFor } = require('./helpers');
const { cookieOf, patientWithWeek } = require('./portal-helpers');
const pw = require('../src/repos/portal-password');
const portal = require('../src/repos/portal');
const { verifyPassword } = require('../src/lib/passwords');

let n = 0;
const accessOf = (patientId) => db.prepare('SELECT * FROM patient_portal_access WHERE patient_id = ?').get(patientId);
async function enabled(email = `clave${++n}@ejemplo.com`, session = admin) {
    const { patient } = await patientWithWeek({ firstName: `P${n}` }, session);
    const res = await api(session).put(`/api/patients/${patient.id}/portal`).send({ googleEmail: email });
    assert.equal(res.status, 200);
    return { patient, email, access: accessOf(patient.id), session };
}

test('la migración 35 agrega la clave al acceso y la tabla de enlaces', () => {
    const cols = db.prepare('PRAGMA table_info(patient_portal_access)').all().map(c => c.name);
    assert.ok(cols.includes('password_hash') && cols.includes('password_set_at'));
    assert.ok(db.prepare('PRAGMA table_info(portal_password_tokens)').all().length > 0);
    assert.equal(db.prepare('SELECT MAX(version) AS v FROM schema_version').get().v >= 35, true);
});

test('el enlace: se guarda solo su hash, vence, se usa una vez y uno nuevo invalida el anterior', async () => {
    const { email } = await enabled();
    const first = pw.createToken(email);
    const stored = db.prepare('SELECT * FROM portal_password_tokens').all();
    assert.ok(stored.every(r => !JSON.stringify(r).includes(first)), 'el token no está en claro');
    const second = pw.createToken(email.toUpperCase());
    assert.equal(pw.consumeToken(first), null, 'el anterior quedó invalidado');
    assert.equal(pw.consumeToken(second), email);
    assert.equal(pw.consumeToken(second), null, 'un solo uso');
    const third = pw.createToken(email);
    db.prepare("UPDATE portal_password_tokens SET expires_at = '2000-01-01T00:00:00.000Z' WHERE used_at IS NULL").run();
    assert.equal(pw.consumeToken(third), null, 'vencido');
    assert.equal(pw.consumeToken('inventado'), null);
    assert.equal(pw.consumeToken(''), null);
});

test('fijar la clave por enlace: todos los accesos activos del correo, sesiones cerradas, historial por consultorio sin la clave', async () => {
    const email = `doble${++n}@ejemplo.com`;
    const a = await enabled(email);
    const b = await enabled(email, sessionFor('admin'));
    const sessionToken = portal.createSession(a.access.id);
    const done = pw.setPasswordForEmail(email, 'una clave larga 123', { via: 'enlace', ip: '1.2.3.4' });
    assert.equal(done.length, 2);
    for (const x of [a, b]) {
        const row = accessOf(x.patient.id);
        assert.ok(verifyPassword('una clave larga 123', row.password_hash));
        assert.ok(row.password_set_at);
        const log = db.prepare("SELECT * FROM audit_log WHERE patient_id = ? AND action = 'portal_password_set'").all(x.patient.id);
        assert.equal(log.length, 1);
        assert.equal(log[0].org_id, x.access.org_id, 'cada consultorio ve solo lo suyo');
        assert.ok(!log[0].changes.includes('una clave') && !log[0].changes.includes('scrypt'));
    }
    assert.equal(portal.resolveSession(sessionToken), null, 'las sesiones se cierran');
    pw.setPasswordForEmail(email, 'otra clave distinta 456', { via: 'enlace' });
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'portal_password_reset'").get().c, 2, 'la segunda vez es un cambio');
});

test('un acceso apagado no recibe clave', async () => {
    const x = await enabled();
    await api().delete(`/api/patients/${x.patient.id}/portal`);
    assert.deepEqual(pw.setPasswordForEmail(x.email, 'una clave larga 123', { via: 'enlace' }), []);
    assert.equal(accessOf(x.patient.id).password_hash, null);
});

test('cambiar el correo, apagar o reactivar borra la clave y los enlaces pendientes', async () => {
    for (const change of ['correo', 'apagar', 'reactivar']) {
        const x = await enabled();
        pw.setPasswordForEmail(x.email, 'una clave larga 123', { via: 'enlace' });
        const token = pw.createToken(x.email);
        const sessionToken = portal.createSession(x.access.id);
        if (change === 'correo') await api().put(`/api/patients/${x.patient.id}/portal`).send({ googleEmail: `nuevo${++n}@ejemplo.com` });
        else {
            await api().delete(`/api/patients/${x.patient.id}/portal`);
            if (change === 'reactivar') await api().put(`/api/patients/${x.patient.id}/portal`).send({ googleEmail: x.email });
        }
        const row = accessOf(x.patient.id);
        assert.equal(row.password_hash, null, change);
        assert.equal(row.password_set_at, null, change);
        assert.equal(pw.consumeToken(token), null, `${change}: el enlace pendiente ya no vale`);
        assert.equal(portal.resolveSession(sessionToken), null);
    }
});

test('cambiar el correo invalida también los enlaces del correo nuevo', async () => {
    const x = await enabled();
    const nuevo = `nuevo${++n}@ejemplo.com`;
    const token = pw.createToken(nuevo);
    await api().put(`/api/patients/${x.patient.id}/portal`).send({ googleEmail: nuevo });
    assert.equal(pw.consumeToken(token), null);
});

test('verificar la entrada: devuelve los accesos cuya clave coincide y no distingue correo inexistente', async () => {
    const x = await enabled();
    pw.setPasswordForEmail(x.email, 'una clave larga 123', { via: 'enlace' });
    assert.deepEqual(pw.verifyLogin(x.email, 'una clave larga 123').map(a => a.id), [x.access.id]);
    assert.deepEqual(pw.verifyLogin(x.email, 'mala'), []);
    assert.deepEqual(pw.verifyLogin('nadie@ejemplo.com', 'una clave larga 123'), []);
    const sinClave = await enabled();
    assert.deepEqual(pw.verifyLogin(sinClave.email, ''), []);
});

test('la ficha del personal ve si tiene clave y desde cuándo, nunca el hash', async () => {
    const x = await enabled();
    pw.setPasswordForEmail(x.email, 'una clave larga 123', { via: 'enlace' });
    const res = await api().get(`/api/patients/${x.patient.id}/portal`);
    assert.equal(res.body.data.access.hasPassword, true);
    assert.ok(res.body.data.access.passwordSetAt);
    assert.ok(!JSON.stringify(res.body).includes('scrypt'));
});

test('la clave: largo 10 a 200, no el correo, no solo espacios', () => {
    assert.equal(pw.checkPassword('corta', 'a@b.com'), 'La clave tiene que tener al menos 10 caracteres');
    assert.ok(pw.checkPassword('x'.repeat(201), 'a@b.com'));
    assert.ok(pw.checkPassword('          ', 'a@b.com'));
    assert.ok(pw.checkPassword('a@b.com', 'a@b.com'));
    assert.equal(pw.checkPassword('una clave larga 123', 'a@b.com'), null);
    assert.ok(pw.checkPassword('ABCDEFGH@ejemplo.com'.toLowerCase(), 'abcdefgh@ejemplo.com'));
});
