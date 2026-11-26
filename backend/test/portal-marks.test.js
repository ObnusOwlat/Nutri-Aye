// Patient portal: the marks keep their history when the plan changes, are audited as the patient's,
// and survive a backup round trip between consultorios (natural key: one mark per patient, day and meal).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, api, sessionFor, admin } = require('./helpers');
const { exportBackup, importBackup } = require('../src/backup/serializer');
const {
    enabledLogin, portalGet, portalPut, patientWithWeek, TODAY, todayKey, squat
} = require('./portal-helpers');

const plannerIdOf = (patientId) => db.prepare('SELECT id FROM week_planner WHERE patient_id = ?').get(patientId).id;
const weekOf = async (patientId) => (await api().get(`/api/patients/${patientId}/portal`)).body.data.lastWeek;

test('cambiar el plan no reescribe la semana: la comida marcada sigue contando y se puede desmarcar', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'plan-cambia@ejemplo.com');
    await portalPut('/portal-api/meal-checks', cookie, { date: TODAY, mealType: 'lunch', status: 'followed' });
    assert.deepEqual((await weekOf(patient.id)).meals, { total: 2, done: 1 });

    // The nutricionista takes the lunch out of the plan
    await api().put(`/api/planner/${plannerIdOf(patient.id)}`).send({ meals: [], activityPlan: { [todayKey]: [squat] } });
    // The mark itself stays. The "planned but unmarked" past meals still come from the current plan, so they go too
    assert.deepEqual((await weekOf(patient.id)).meals, { total: 1, done: 1 }, 'la marca de hoy se mantiene');

    // A meal that is not in the plan cannot be marked, but the existing mark can be removed
    assert.equal((await portalPut('/portal-api/meal-checks', cookie, { date: TODAY, mealType: 'dinner', status: 'followed' })).status, 404);
    assert.equal((await portalPut('/portal-api/meal-checks', cookie, { date: TODAY, mealType: 'lunch', status: null })).status, 200);
    assert.deepEqual((await weekOf(patient.id)).meals, { total: 0, done: 0 }, 'desmarcada y fuera del plan: no cuenta');
});

test('un tilde de ejercicio se puede quitar aunque el ejercicio ya no esté en el plan', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'tilde-sale@ejemplo.com');
    assert.equal((await portalPut('/portal-api/checks', cookie, { date: TODAY, itemId: squat.id, done: true })).status, 200);
    await api().put(`/api/planner/${plannerIdOf(patient.id)}`).send({ activityPlan: { [todayKey]: [] } });
    assert.equal((await portalPut('/portal-api/checks', cookie, { date: TODAY, itemId: squat.id, done: false })).status, 200);
    const row = db.prepare('SELECT item_name, done_at FROM exercise_checks WHERE patient_id = ? AND item_id = ?').get(patient.id, squat.id);
    assert.equal(row.done_at, null, 'queda desmarcado, la fila sigue');
    assert.equal(row.item_name, squat.name, 'guarda el nombre del ejercicio como se tildó');
});

test('cada cambio de una marca de comida queda en la auditoría con actor paciente y sin nota en claro para el consultorio', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'auditoria-comida@ejemplo.com');
    await portalPut('/portal-api/meal-checks', cookie, { date: TODAY, mealType: 'lunch', status: 'other', note: 'Sopa' });
    await portalPut('/portal-api/meal-checks', cookie, { date: TODAY, mealType: 'lunch', status: null });

    const rows = db.prepare("SELECT action, user_id, changes FROM audit_log WHERE entity = 'meal_check' AND patient_id = ? ORDER BY rowid").all(patient.id);
    assert.deepEqual(rows.map(r => r.action), ['meal_mark', 'meal_mark']);
    assert.ok(rows.every(r => r.user_id === null && JSON.parse(r.changes).actor === 'paciente'));
    assert.deepEqual(JSON.parse(rows[0].changes).status, 'other');
});

test('el respaldo de las marcas viaja entre consultorios y se restaura sobre una marca con otro id', async () => {
    const { patient } = await patientWithWeek({ firstName: 'Viajera' });
    const cookie = await enabledLogin(patient.id, 'viaje-marcas@ejemplo.com');
    await portalPut('/portal-api/meal-checks', cookie, { date: TODAY, mealType: 'lunch', status: 'followed' });
    const full = exportBackup({ orgId: admin.orgId });
    const backup = {
        ...full,
        tables: {
            patients: full.tables.patients.filter(r => r.id === patient.id),
            patient_portal_access: full.tables.patient_portal_access.filter(r => r.patient_id === patient.id),
            meal_checks: full.tables.meal_checks.filter(r => r.patient_id === patient.id)
        }
    };
    assert.equal(backup.tables.meal_checks.length, 1);

    // Restored into another consultorio: the patient and its mark move with it
    db.prepare('DELETE FROM patients WHERE id = ?').run(patient.id);
    const other = sessionFor('admin');
    importBackup({ orgId: other.orgId }, backup);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM meal_checks WHERE patient_id = ?').get(patient.id).n, 1);

    // A database that already has the same mark with another id: the backup's row takes its place
    db.prepare("UPDATE meal_checks SET id = 'otro-id' WHERE patient_id = ?").run(patient.id);
    importBackup({ orgId: other.orgId }, backup);
    const rows = db.prepare('SELECT id, status FROM meal_checks WHERE patient_id = ?').all(patient.id);
    assert.equal(rows.length, 1, 'una sola marca por paciente, día y comida');
    assert.equal(rows[0].id, backup.tables.meal_checks[0].id);
    assert.equal(rows[0].status, 'followed');
});

test('la base no acepta un estado ni un tipo de comida inventados', () => {
    const { patient } = { patient: { id: 'paciente-de-prueba' } };
    assert.throws(() => db.prepare(`INSERT INTO meal_checks (id, patient_id, date, meal_type, status, created_at, updated_at)
        VALUES ('x1', ?, ?, 'brunch', 'followed', 'a', 'a')`).run(patient.id, TODAY), /CHECK constraint/);
    assert.throws(() => db.prepare(`INSERT INTO meal_checks (id, patient_id, date, meal_type, status, note, created_at, updated_at)
        VALUES ('x2', ?, ?, 'lunch', 'followed', 'nota', 'a', 'a')`).run(patient.id, TODAY), /CHECK constraint/);
});
