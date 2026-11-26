// §8.bis del diseño: el respaldo del consultorio no lleva las claves de los pacientes y no puede fijarlas.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, api, admin, sessionFor, createPatient } = require('./helpers');
const pw = require('../src/repos/portal-password');
const portal = require('../src/repos/portal');
const { verifyPassword } = require('../src/lib/passwords');

let n = 0;
const PASS = 'una clave larga 123';
const accessOf = (patientId) => db.prepare('SELECT * FROM patient_portal_access WHERE patient_id = ?').get(patientId);
async function patientWithPassword(session = admin) {
    const patient = await createPatient({ firstName: `Resp${++n}` }, session);
    const email = `resp${n}@ejemplo.com`;
    await api(session).put(`/api/patients/${patient.id}/portal`).send({ googleEmail: email });
    pw.setPasswordForEmail(email, PASS, { via: 'enlace' });
    return { patient, email };
}
const exported = async (session = admin) => (await api(session).get('/api/backup/export')).body;

test('(a)(f) el respaldo exportado no trae password_hash ni password_set_at, ni el hash en ninguna parte', async () => {
    const { patient } = await patientWithPassword();
    const hash = accessOf(patient.id).password_hash;
    assert.ok(hash);
    const res = await api().get('/api/backup/export');
    const rows = res.body.tables.patient_portal_access;
    assert.ok(rows.length > 0);
    assert.ok(rows.every(r => !('password_hash' in r) && !('password_set_at' in r)));
    assert.ok(!res.text.includes(hash), 'el hash no aparece en toda la respuesta');
    assert.ok(!res.text.includes('scrypt$'));
});

test('(b) importar un respaldo armado con password_hash en un acceso NUEVO lo deja sin clave', async () => {
    const other = sessionFor('admin');
    const { patient, email } = await patientWithPassword(other);
    const backup = await exported(other);
    const forged = hashOf(PASS);
    backup.tables.patient_portal_access[0].password_hash = forged;
    backup.tables.patient_portal_access[0].password_set_at = '2026-01-01T00:00:00.000Z';
    // el acceso se pierde del todo y se restaura desde el archivo manipulado
    db.prepare('DELETE FROM portal_sessions WHERE access_id = ?').run(accessOf(patient.id).id);
    db.prepare('DELETE FROM patient_portal_access WHERE patient_id = ?').run(patient.id);
    const res = await api(other).post('/api/backup/import').send(backup);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = accessOf(patient.id);
    assert.ok(row, 'el acceso volvió');
    assert.equal(row.password_hash, null);
    assert.equal(row.password_set_at, null);
    assert.equal(pw.verifyLogin(email, PASS).length, 0);
});

function hashOf(pass) { return require('../src/lib/passwords').hashPassword(pass); }

test('(c) en un acceso EXISTENTE con clave, un respaldo con otro hash no la cambia', async () => {
    const { patient, email } = await patientWithPassword();
    const backup = await exported();
    const mine = backup.tables.patient_portal_access.find(r => r.patient_id === patient.id);
    mine.password_hash = hashOf('clave del atacante 999');
    mine.password_set_at = '2020-01-01T00:00:00.000Z';
    const before = accessOf(patient.id);
    assert.equal((await api().post('/api/backup/import').send(backup)).status, 200);
    const after = accessOf(patient.id);
    assert.equal(after.password_hash, before.password_hash);
    assert.equal(after.password_set_at, before.password_set_at);
    assert.equal(pw.verifyLogin(email, 'clave del atacante 999').length, 0);
    assert.equal(pw.verifyLogin(email, PASS).length, 1);
});

test('restaurar un acceso igual (mismo correo, activo) conserva la clave y las sesiones', async () => {
    const { patient } = await patientWithPassword();
    const token = portal.createSession(accessOf(patient.id).id);
    assert.equal((await api().post('/api/backup/import').send(await exported())).status, 200);
    assert.ok(accessOf(patient.id).password_hash);
    assert.ok(portal.resolveSession(token));
});

// S-06: si el acceso ya existe, el correo es el del destino: un respaldo viejo no devuelve la entrada a un correo corregido
test('(d) importar con otro correo no cambia el correo de un acceso existente, ni su clave ni sus sesiones', async () => {
    const { patient, email } = await patientWithPassword();
    const token = portal.createSession(accessOf(patient.id).id);
    const link = pw.createToken(email);
    const backup = await exported();
    const mine = backup.tables.patient_portal_access.find(r => r.patient_id === patient.id);
    mine.google_email = `otro${++n}@ejemplo.com`;
    assert.equal((await api().post('/api/backup/import').send(backup)).status, 200);
    assert.equal(accessOf(patient.id).google_email, email);
    assert.ok(accessOf(patient.id).password_hash);
    assert.ok(portal.resolveSession(token));
    assert.ok(pw.consumeToken(link));
});

// S-06: el estado (apagado/pausado) es el del destino; el respaldo ya no lo cambia, así que tampoco toca la clave por eso
test('(d) un respaldo que trae el acceso apagado no cambia el estado de destino ni su clave', async () => {
    const { patient, email } = await patientWithPassword();
    const backup = await exported();
    await api().delete(`/api/patients/${patient.id}/portal`);
    await api().put(`/api/patients/${patient.id}/portal`).send({ googleEmail: email });
    pw.setPasswordForEmail(email, 'segunda clave larga 456', { via: 'enlace' });
    const mine = backup.tables.patient_portal_access.find(r => r.patient_id === patient.id);
    mine.deactivated_at = '2026-01-01T00:00:00.000Z';   // el respaldo lo traía apagado, pero acá se volvió a habilitar después
    assert.equal((await api().post('/api/backup/import').send(backup)).status, 200);
    assert.equal(accessOf(patient.id).deactivated_at, null);
    assert.ok(accessOf(patient.id).password_hash, 'la clave nueva de destino sigue');
});

test('(e) la importación de datos del navegador (onlyNew) también ignora las claves', () => {
    const { importBackup } = require('../src/backup/serializer');
    const x = db.prepare('SELECT * FROM patient_portal_access WHERE password_hash IS NOT NULL LIMIT 1').get();
    // existente: no se toca
    importBackup({ orgId: x.org_id, userId: null }, { tables: { patient_portal_access: [{ ...x, password_hash: hashOf('x'.repeat(12)) }] } }, { onlyNew: true });
    assert.equal(accessOf(x.patient_id).password_hash, x.password_hash);
    // nuevo: nace sin clave
    db.prepare('DELETE FROM portal_sessions WHERE access_id = ?').run(x.id);
    db.prepare('DELETE FROM patient_portal_access WHERE id = ?').run(x.id);
    importBackup({ orgId: x.org_id, userId: null }, { tables: { patient_portal_access: [{ ...x, password_hash: hashOf('y'.repeat(12)), password_set_at: 'x' }] } }, { onlyNew: true });
    assert.ok(accessOf(x.patient_id));
    assert.equal(accessOf(x.patient_id).password_hash, null);
});

test('las columnas secretas solo salen por lista: una columna nueva marcada como secreta se excluye sola', () => {
    const { SECRET_COLUMNS, exportSql } = require('../src/backup/tables');
    assert.deepEqual(SECRET_COLUMNS.patient_portal_access.sort(), ['password_hash', 'password_set_at']);
    assert.ok(!/password_hash/.test(exportSql('patient_portal_access')));
    assert.ok(/google_email/.test(exportSql('patient_portal_access')));
});
