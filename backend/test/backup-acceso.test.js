// S-06: restaurar no revierte decisiones de acceso al portal (revocar, pausar) y no supera el cupo de licencias.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, api, sessionFor, createPatient } = require('./helpers');
const portal = require('../src/repos/portal');
const seats = require('../src/repos/portal-seats');
const subs = require('../src/repos/subscriptions');

let n = 0;
const ctxOf = (staff) => ({ orgId: staff.orgId, userId: staff.userId, ip: null });
const accessRow = (patientId) => db.prepare('SELECT * FROM patient_portal_access WHERE patient_id = ?').get(patientId);
const exported = async (staff) => JSON.parse(JSON.stringify((await api(staff).get('/api/backup/export')).body));
async function withAccess(staff) {
    const patient = await createPatient({ firstName: 'Acceso', lastName: `Restore${++n}` }, staff);
    portal.enable(ctxOf(staff), patient.id, `acceso-restore${n}@ejemplo.com`);
    return patient;
}

test('un acceso revocado después del respaldo sigue revocado al restaurar', async () => {
    const staff = sessionFor('admin');
    const patient = await withAccess(staff);
    const backup = await exported(staff);
    portal.disable(ctxOf(staff), patient.id);
    assert.ok(accessRow(patient.id).deactivated_at);
    assert.equal((await api(staff).post('/api/backup/import').send(backup)).status, 200);
    const row = accessRow(patient.id);
    assert.ok(row.deactivated_at, 'sigue revocado');
    assert.ok(row.deactivated_by);
});

test('una pausa a mano puesta después del respaldo no se levanta al restaurar', async () => {
    const staff = sessionFor('admin');
    const patient = await withAccess(staff);
    const backup = await exported(staff);
    seats.pauseByHand(ctxOf(staff), patient.id);
    assert.equal((await api(staff).post('/api/backup/import').send(backup)).status, 200);
    const row = accessRow(patient.id);
    assert.ok(row.paused_at, 'sigue pausado');
    assert.equal(row.paused_reason, 'manual');
});

test('un correo corregido después del respaldo no vuelve al correo equivocado al restaurar', async () => {
    const staff = sessionFor('admin');
    const patient = await createPatient({ firstName: 'Correo', lastName: 'Corregido' }, staff);
    portal.enable(ctxOf(staff), patient.id, 'equivocado-restore@ejemplo.com');
    const backup = await exported(staff);
    portal.enable(ctxOf(staff), patient.id, 'correcto-restore@ejemplo.com');
    assert.equal(accessRow(patient.id).google_email, 'correcto-restore@ejemplo.com');
    assert.equal((await api(staff).post('/api/backup/import').send(backup)).status, 200);
    assert.equal(accessRow(patient.id).google_email, 'correcto-restore@ejemplo.com');
    assert.equal(portal.findByGoogleEmail('equivocado-restore@ejemplo.com').length, 0, 'el correo equivocado no entra');
});

test('una cuenta de Google vinculada después del respaldo no vuelve a la anterior al restaurar', async () => {
    const staff = sessionFor('admin');
    const patient = await createPatient({ firstName: 'Cuenta', lastName: 'Google' }, staff);
    portal.enable(ctxOf(staff), patient.id, 'cuenta-a-restore@ejemplo.com');
    portal.bindGoogleAccount(accessRow(patient.id).id, 'sub-de-A');
    const backup = await exported(staff);
    portal.enable(ctxOf(staff), patient.id, 'cuenta-b-restore@ejemplo.com');
    portal.bindGoogleAccount(accessRow(patient.id).id, 'sub-de-B');
    assert.equal((await api(staff).post('/api/backup/import').send(backup)).status, 200);
    const row = accessRow(patient.id);
    assert.equal(row.google_email, 'cuenta-b-restore@ejemplo.com');
    assert.equal(row.google_sub, 'sub-de-B');
});

// Two patients with an access each; one patient is deactivated, a third gets an access; then the backup (with both) comes back
async function reactivatedPatientScenario(seatsLimit) {
    const staff = sessionFor('admin');
    db.prepare(`INSERT INTO org_subscriptions (org_id, seats, status, trial_ends_at) VALUES (?, ?, 'trial', '2999-01-01')`).run(staff.orgId, seatsLimit);
    const keep = await withAccess(staff);
    const comesBack = await withAccess(staff);
    const backup = await exported(staff);
    assert.equal((await api(staff).delete(`/api/patients/${comesBack.id}`)).status, 200);
    const newer = await withAccess(staff);
    return { staff, keep, comesBack, newer, backup };
}

test('restaurar un paciente con acceso existente no supera el cupo: el acceso que vuelve a contar queda pausado por cupo', async () => {
    const { staff, keep, comesBack, newer, backup } = await reactivatedPatientScenario(2);
    assert.equal(subs.usedSeats(staff.orgId), 2);
    assert.equal((await api(staff).post('/api/backup/import').send(backup)).status, 200);
    assert.equal(subs.usedSeats(staff.orgId), 2, 'no pasa del cupo');
    const back = accessRow(comesBack.id);
    assert.ok(back.paused_at);
    assert.equal(back.paused_reason, 'quota');
    assert.equal(accessRow(keep.id).paused_at, null);
    assert.equal(accessRow(newer.id).paused_at, null);
});

test('control: con lugar en el cupo, el paciente que vuelve conserva su acceso activo', async () => {
    const { staff, comesBack, backup } = await reactivatedPatientScenario(3);
    assert.equal((await api(staff).post('/api/backup/import').send(backup)).status, 200);
    assert.equal(subs.usedSeats(staff.orgId), 3);
    assert.equal(accessRow(comesBack.id).paused_at, null);
});

test('control: un acceso activo y sin cambios sigue activo', async () => {
    const staff = sessionFor('admin');
    const patient = await withAccess(staff);
    const backup = await exported(staff);
    assert.equal((await api(staff).post('/api/backup/import').send(backup)).status, 200);
    assert.equal(accessRow(patient.id).deactivated_at, null);
    assert.equal(accessRow(patient.id).paused_at, null);
});

test('un respaldo con accesos nuevos no supera el cupo: los que sobran quedan pausados por cupo, el existente no se toca', async () => {
    const staff = sessionFor('admin');
    db.prepare(`INSERT INTO org_subscriptions (org_id, seats, status, trial_ends_at) VALUES (?, 1, 'trial', '2999-01-01')`).run(staff.orgId);
    const first = await withAccess(staff);
    const backup = await exported(staff);
    const patientRow = backup.tables.patients.find(p => p.id === first.id);
    const accessCopy = backup.tables.patient_portal_access.find(a => a.patient_id === first.id);
    backup.tables.patients.push({ ...patientRow, id: 'pac-extra-cupo', first_name: 'Extra' });
    backup.tables.patient_portal_access.push({ ...accessCopy, id: 'acc-extra-cupo', patient_id: 'pac-extra-cupo', google_email: 'extra-cupo@ejemplo.com', enabled_at: '2999-01-01T00:00:00.000Z' });
    assert.equal(subs.usedSeats(staff.orgId), 1);
    assert.equal((await api(staff).post('/api/backup/import').send(backup)).status, 200);
    assert.equal(subs.usedSeats(staff.orgId), 1, 'no pasa del cupo');
    const extra = db.prepare("SELECT * FROM patient_portal_access WHERE id = 'acc-extra-cupo'").get();
    assert.ok(extra.paused_at);
    assert.equal(extra.paused_reason, 'quota');
    assert.equal(accessRow(first.id).paused_at, null, 'el acceso que ya estaba no se toca');
});

test('si el cupo falla, el restore se revierte (misma transacción)', async () => {
    const staff = sessionFor('admin');
    db.prepare(`INSERT INTO org_subscriptions (org_id, seats, status, trial_ends_at) VALUES (?, 1, 'trial', '2999-01-01')`).run(staff.orgId);
    const first = await withAccess(staff);
    const backup = await exported(staff);
    backup.tables.patients.push({ ...backup.tables.patients.find(p => p.id === first.id), id: 'pac-cupo-roto', first_name: 'Roto' });
    backup.tables.patient_portal_access.push({ ...backup.tables.patient_portal_access[0], id: 'acc-cupo-roto', patient_id: 'pac-cupo-roto', google_email: 'roto-cupo@ejemplo.com' });
    db.exec("CREATE TRIGGER cupo_roto BEFORE UPDATE OF paused_at ON patient_portal_access WHEN NEW.id = 'acc-cupo-roto' BEGIN SELECT RAISE(ABORT, 'cupo caído'); END");
    try {
        assert.notEqual((await api(staff).post('/api/backup/import').send(backup)).status, 200);
        assert.equal(db.prepare("SELECT 1 FROM patient_portal_access WHERE id = 'acc-cupo-roto'").get(), undefined);
    } finally { db.exec('DROP TRIGGER cupo_roto'); }
});
