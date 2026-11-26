const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, admin, createPatient } = require('./helpers');
const progress = require('../src/repos/portal-progress');

test('agua al tope devuelve el delta aplicado también al reintentar y deshace solo ese delta', async () => {
    const patient = await createPatient();
    const session = { patientId: patient.id, orgId: admin.orgId, accessId: 'ficticio' };
    const date = '2026-10-28';
    db.prepare('INSERT INTO water_logs(id,patient_id,date,ml,created_at,updated_at) VALUES(?,?,?,?,?,?)')
        .run('agua-tope', patient.id, date, 9900, date, date);
    const added = progress.addWater(session, date, 'borde-tope', 500);
    assert.equal(added.ml, 10000);
    assert.equal(added.appliedMl, 100);
    const retry = progress.addWater(session, date, 'borde-tope', 500);
    assert.equal(retry.ml, 10000);
    assert.equal(retry.appliedMl, 100, 'una respuesta perdida conserva cuánto aplicó ese toque');
    assert.equal(progress.addWater(session, date, 'undo-tope', -retry.appliedMl).ml, 9900);

    progress.addWater(session, date, 'llenar-tope', 500);
    const noChange = progress.addWater(session, date, 'ya-lleno', 500);
    assert.equal(noChange.ml, 10000);
    assert.equal(noChange.appliedMl, 0, 'si no agregó nada no hay nada que deshacer');
    const row = db.prepare('SELECT applied_ml FROM water_entries WHERE id = ?').get(`${patient.id}:ya-lleno`);
    assert.equal(row.applied_ml, 0);
});
