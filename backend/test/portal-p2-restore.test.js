const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, admin, createPatient } = require('./helpers');
const { exportBackup, importBackup } = require('../src/backup/serializer');
const progress = require('../src/repos/portal-progress');

// A portal measurement as it was saved before the nutricionista took over the weight
const recordMeasure = (session, date, { weight, waist }) => db.prepare(`
    INSERT INTO patient_metrics (id, patient_id, date, weight, waist, source, activity_level, created_at)
    VALUES (?, ?, ?, ?, ?, 'portal', NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`)
    .run(`pm-${Math.random().toString(36).slice(2)}`, session.patientId, date, weight, waist);

test('restore reactiva la métrica respaldada sin perder la posterior del mismo día; es repetible', async () => {
    const patient = await createPatient();
    const session = { patientId: patient.id, orgId: admin.orgId, accessId: 'ficticio' };
    const date = '2026-10-28';
    recordMeasure(session, date, { weight: 75, waist: 85 });
    const snapshot = exportBackup({ orgId: admin.orgId });
    const original = db.prepare('SELECT * FROM patient_metrics WHERE patient_id = ?').get(patient.id);
    db.prepare('UPDATE patient_metrics SET deactivated_at = ? WHERE id = ?').run('2026-10-28T12:00:00Z', original.id);
    recordMeasure(session, date, { weight: 80, waist: 90 });
    const newer = db.prepare('SELECT * FROM patient_metrics WHERE patient_id = ? AND deactivated_at IS NULL').get(patient.id);

    for (let attempt = 0; attempt < 2; attempt++) {
        importBackup({ orgId: admin.orgId }, snapshot);
        const rows = db.prepare('SELECT * FROM patient_metrics WHERE patient_id = ?').all(patient.id);
        assert.equal(rows.length, 2, 'ambas identidades siguen en la base');
        const active = rows.filter(row => !row.deactivated_at);
        assert.equal(active.length, 1);
        assert.equal(active[0].id, original.id);
        assert.equal(active[0].weight, 75);
        const retained = rows.find(row => row.id === newer.id);
        assert.equal(retained.weight, 80);
        assert.equal(retained.waist, 90);
        assert.ok(retained.deactivated_at, 'la posterior se conserva como historia');
    }
});
