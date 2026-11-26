// Migration 24 rebuilds exercise_checks: every row must survive, and a backup from before it must restore.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, admin, sessionFor } = require('./helpers');
const { exportBackup, importBackup } = require('../src/backup/serializer');
const { rebuildExerciseChecks } = require('../src/db/schema/portal-marks');

test('la reconstrucción de exercise_checks copia cada fila y pone fechas a las viejas', () => {
    const old = require('better-sqlite3')(':memory:');
    old.exec(`CREATE TABLE patients (id TEXT PRIMARY KEY);
        CREATE TABLE exercise_checks (
        id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, date TEXT NOT NULL, item_id TEXT NOT NULL, done_at TEXT,
        UNIQUE (patient_id, date, item_id));
        INSERT INTO patients VALUES ('p1'), ('p2');
        INSERT INTO exercise_checks VALUES ('a', 'p1', '2026-10-01', 'e1', '2026-10-01 08:00:00');
        INSERT INTO exercise_checks VALUES ('b', 'p1', '2026-10-01', 'e2', NULL);
        INSERT INTO exercise_checks VALUES ('c', 'p2', '2026-10-02', 'e1', '2026-10-02 09:00:00');`);
    rebuildExerciseChecks(old);
    const rows = old.prepare('SELECT id, done_at, item_name, created_at, updated_at FROM exercise_checks ORDER BY id').all();
    assert.equal(rows.length, 3, 'ninguna fila se pierde');
    assert.deepEqual(rows.map(r => r.id), ['a', 'b', 'c']);
    assert.equal(rows[0].done_at, '2026-10-01 08:00:00');
    assert.equal(rows[0].created_at, '2026-10-01 08:00:00', 'la fecha de creación es la del tilde');
    assert.equal(rows[1].done_at, null, 'lo desmarcado sigue desmarcado');
    assert.ok(rows[1].created_at, 'la fila desmarcada también tiene fecha');
    assert.equal(rows[0].item_name, '');
    old.close();
});

test('un respaldo de antes de la 24 (sin fechas en los tildes) se restaura en la base actual', () => {
    const owner = admin;
    const { patient } = { patient: db.prepare("INSERT INTO patients (id, org_id, first_name, last_name, created_at) VALUES ('mig24-p', ?, 'Vieja', 'Respaldo', datetime('now'))").run(owner.orgId) && { id: 'mig24-p' } };
    const full = exportBackup({ orgId: owner.orgId });
    const oldBackup = {
        ...full,
        tables: {
            patients: full.tables.patients.filter(r => r.id === patient.id),
            exercise_checks: [{ id: 'old-tick', patient_id: patient.id, date: '2026-10-20', item_id: 'ej-x', done_at: '2026-10-20 10:00:00' }]
        }
    };
    const other = sessionFor('admin');
    db.prepare('DELETE FROM patients WHERE id = ?').run(patient.id);
    importBackup({ orgId: other.orgId }, oldBackup);
    const row = db.prepare('SELECT item_name, created_at, updated_at, done_at FROM exercise_checks WHERE id = ?').get('old-tick');
    assert.ok(row, 'la fila del respaldo viejo entra');
    assert.equal(row.created_at, '2026-10-20 10:00:00');
    assert.equal(row.item_name, '');
});
