// S-07: un restore o una importación del navegador deja entrada por paciente con el campo que cambió,
// dentro de la misma transacción que el cambio.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, api, admin, createPatient } = require('./helpers');

const rowsOf = (data) => (Array.isArray(data) ? data : data.rows);

async function patientWithReceipt() {
    const patient = await createPatient({ firstName: 'Registro', lastName: 'Restore', notes: 'Nota original' });
    const client = (await api().post(`/api/patients/${patient.id}/sync-to-billing`)).body.data;
    const invoice = (await api().post('/billing-api/invoices').send({ clientId: client.id, items: [{ description: 'Consulta', unitPrice: 100000 }] })).body.data;
    return { patient, invoice };
}

test('un restore que cambia una nota y un recibo deja entrada por paciente con el campo', async () => {
    const { patient, invoice } = await patientWithReceipt();
    const backup = JSON.parse(JSON.stringify((await api().get('/api/backup/export')).body));
    backup.tables.patients.find(p => p.id === patient.id).notes = 'Nota editada en el archivo';
    const row = backup.tables.billing_invoices.find(i => i.id === invoice.id);
    row.total = 1; row.status = 'PAID';

    const before = db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n;
    assert.equal((await api().post('/api/backup/import').send(backup)).status, 200);

    const entries = db.prepare('SELECT * FROM audit_log WHERE id > ? AND patient_id = ?').all(before, patient.id);
    const note = entries.find(e => e.entity === 'patient');
    assert.ok(note, 'entrada del paciente');
    assert.deepEqual(JSON.parse(note.changes).notes, ['Nota original', 'Nota editada en el archivo']);
    const receipt = entries.find(e => e.entity === 'invoice');
    assert.ok(receipt, 'entrada del recibo, ligada al paciente por su cliente');
    const changes = JSON.parse(receipt.changes);
    assert.deepEqual(changes.total, [100000, 1]);
    assert.deepEqual(changes.status, ['UNPAID', 'PAID']);
    assert.equal(note.user_id, admin.userId);

    const history = rowsOf((await api().get(`/api/patients/${patient.id}/history`)).body.data);
    assert.ok(history.some(e => e.entity === 'patient' && e.changes?.notes), 'se ve en el historial del paciente');
});

test('un restore que no cambia nada no agrega entradas por paciente', async () => {
    const { patient } = await patientWithReceipt();
    const backup = (await api().get('/api/backup/export')).body;
    const before = db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n;
    assert.equal((await api().post('/api/backup/import').send(backup)).status, 200);
    const added = db.prepare('SELECT * FROM audit_log WHERE id > ?').all(before);
    assert.deepEqual(added.filter(e => e.patient_id === patient.id), []);
    assert.equal(added.filter(e => e.entity === 'backup').length, 1);
});

test('el registro del restore queda dentro de la transacción: si falla, no queda ni el cambio ni su entrada', async () => {
    const { patient } = await patientWithReceipt();
    const backup = JSON.parse(JSON.stringify((await api().get('/api/backup/export')).body));
    backup.tables.patients.find(p => p.id === patient.id).notes = 'No debe quedar';
    // Referencia inexistente al final del archivo: el restore entero se revierte
    backup.tables.patient_metrics = [{ id: 'm-roto', patient_id: 'no-existe', date: '2026-01-01', weight: 70 }];
    const before = db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n;
    const res = await api().post('/api/backup/import').send(backup);
    assert.notEqual(res.status, 200);
    assert.equal(db.prepare('SELECT notes FROM patients WHERE id = ?').get(patient.id).notes, 'Nota original');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n, before);
});

test('si el registro falla, el restore se revierte (misma transacción)', async () => {
    const { patient } = await patientWithReceipt();
    const backup = JSON.parse(JSON.stringify((await api().get('/api/backup/export')).body));
    backup.tables.patients.find(p => p.id === patient.id).notes = 'Tampoco debe quedar';
    db.exec('CREATE TRIGGER fallar_registro BEFORE INSERT ON audit_log WHEN NEW.entity = \'backup\' BEGIN SELECT RAISE(ABORT, \'registro caído\'); END');
    try {
        const res = await api().post('/api/backup/import').send(backup);
        assert.notEqual(res.status, 200);
        assert.equal(db.prepare('SELECT notes FROM patients WHERE id = ?').get(patient.id).notes, 'Nota original');
    } finally {
        db.exec('DROP TRIGGER fallar_registro');
    }
});

test('/api/migration/browser-data deja una entrada por paciente nuevo', async () => {
    const before = db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n;
    const res = await api().post('/api/migration/browser-data').send({
        patients: [{ id: 'bd-pac-1', firstName: 'Del', lastName: 'Navegador', notes: 'Viene del navegador' }]
    });
    assert.equal(res.status, 200);
    const entries = db.prepare('SELECT * FROM audit_log WHERE id > ? AND patient_id = ?').all(before, 'bd-pac-1');
    const created = entries.find(e => e.entity === 'patient' && e.action === 'create');
    assert.ok(created, 'entrada de alta con patient_id');
    assert.equal(JSON.parse(created.changes).first_name[1], 'Del');
    assert.equal(created.user_id, admin.userId);
});
