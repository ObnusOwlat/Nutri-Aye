// S-07, devolución de Codex sobre #115: pertenencia antes de registrar, archivos parciales, metas y results_json.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, api, admin, sessionFor, createPatient, createIngredient, createRecipe } = require('./helpers');

const NOW = '2026-11-08T10:00:00.000Z';
const entriesAfter = (id, where = '1=1', ...args) => db.prepare(`SELECT * FROM audit_log WHERE id > ? AND ${where}`).all(id, ...args);
const lastId = () => db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM audit_log').get().n;
const only = (backup, tables) => ({ ...backup, tables: Object.fromEntries(tables.map(t => [t, backup.tables[t]])) });

// A plan of another consultorio from before the meal lists: old meal rows and one deactivated element, none active
async function foreignLegacyPlan({ activeItem }) {
    const b = sessionFor();
    const food = await createIngredient({}, b);
    const recipe = await createRecipe(food.id, { name: 'Receta ajena real' }, b);
    const patient = await createPatient({ firstName: 'Ajena', lastName: 'Paciente' }, b);
    const planId = `plan-ajeno-${Math.random().toString(36).slice(2)}`;
    db.prepare(`INSERT INTO patient_plans (id, patient_id, name, start_date, created_at, updated_at) VALUES (?, ?, 'Plan ajeno', '2026-11-01', ?, ?)`)
        .run(planId, patient.id, NOW, NOW);
    db.prepare('INSERT INTO patient_plan_meals (id, patient_plan_id, day_of_week, meal_type, recipe_id) VALUES (?, ?, ?, ?, ?)')
        .run(`${planId}-m`, planId, 'monday', 'lunch', recipe.id);
    const item = (suffix, deactivated) => db.prepare(`INSERT INTO patient_plan_items
        (id, patient_plan_id, day, meal_type, position, kind, recipe_id, created_at, deactivated_at) VALUES (?, ?, 'tuesday', 'lunch', 1, 'recipe', ?, ?, ?)`)
        .run(`${planId}-${suffix}`, planId, recipe.id, NOW, deactivated ? NOW : null);
    item('off', true);
    if (activeItem) item('on', false);
    return { patient, planId, recipe };
}
const activeItems = (planId) => db.prepare('SELECT COUNT(*) AS n FROM patient_plan_items WHERE patient_plan_id = ? AND deactivated_at IS NULL').get(planId).n;

for (const activeItem of [false, true]) {
    test(`migración con un plan ajeno (${activeItem ? 'con elemento activo' : 'solo elemento desactivado'}): no lo toca ni lo registra`, async () => {
        const { patient, planId } = await foreignLegacyPlan({ activeItem });
        const before = lastId();
        const active = activeItems(planId);
        const res = await api().post('/api/migration/browser-data').send({
            patients: [{ id: patient.id, firstName: 'Ajena', lastName: 'Paciente' }],
            patientPlans: [{ id: planId, patientId: patient.id, name: 'Plan ajeno' }]
        });
        assert.equal(res.status, 200);
        assert.equal(activeItems(planId), active, 'el plan ajeno no se reconstruye');
        assert.deepEqual(entriesAfter(before, 'patient_id = ?', patient.id), [], 'nada del paciente ajeno en el registro');
        assert.deepEqual(entriesAfter(before, "org_id = ? AND entity = 'plan'", admin.orgId), []);
    });
}

test('un respaldo con solo los renglones de un recibo registra el recibo del paciente', async () => {
    const patient = await createPatient({ firstName: 'Parcial', lastName: 'Recibo' });
    const client = (await api().post(`/api/patients/${patient.id}/sync-to-billing`)).body.data;
    const invoice = (await api().post('/billing-api/invoices').send({ clientId: client.id, items: [{ description: 'Consulta', unitPrice: 100000 }] })).body.data;
    const backup = JSON.parse(JSON.stringify((await api().get('/api/backup/export')).body));
    backup.tables.billing_invoice_items.find(i => i.invoice_id === invoice.id).unit_price = 5;
    const before = lastId();
    assert.equal((await api().post('/api/backup/import').send(only(backup, ['billing_invoice_items']))).status, 200);
    const entry = entriesAfter(before, "entity = 'invoice' AND entity_id = ?", invoice.id)[0];
    assert.ok(entry, 'entrada del recibo');
    assert.equal(entry.patient_id, patient.id);
    assert.ok(JSON.parse(entry.changes).items);
});

test('un respaldo con solo los elementos de una semana registra la semana del paciente', async () => {
    const food = await createIngredient({ name: 'Arroz parcial' });
    const recipe = await createRecipe(food.id, { name: 'Receta parcial' });
    const patient = await createPatient({ firstName: 'Parcial', lastName: 'Semana' });
    const planner = (await api().post('/api/planner').send({ patientId: patient.id })).body.data;
    await api().put(`/api/planner/${planner.id}`).send({ meals: [{ day: 'monday', mealType: 'lunch', recipeId: recipe.id }] });
    const backup = JSON.parse(JSON.stringify((await api().get('/api/backup/export')).body));
    const item = backup.tables.week_planner_items.find(i => i.planner_id === planner.id);
    assert.ok(item);
    item.day = 'friday';
    const before = lastId();
    assert.equal((await api().post('/api/backup/import').send(only(backup, ['week_planner_items']))).status, 200);
    const entry = entriesAfter(before, "entity = 'planner' AND entity_id = ?", planner.id)[0];
    assert.ok(entry, 'entrada de la semana');
    assert.equal(entry.patient_id, patient.id);
});

test('un respaldo con elementos de una semana ajena no registra nada', async () => {
    const b = sessionFor();
    const food = await createIngredient({}, b);
    const recipe = await createRecipe(food.id, { name: 'Receta de B' }, b);
    const patient = await createPatient({ firstName: 'De', lastName: 'B' }, b);
    const planner = (await api(b).post('/api/planner').send({ patientId: patient.id })).body.data;
    await api(b).put(`/api/planner/${planner.id}`).send({ meals: [{ day: 'monday', mealType: 'lunch', recipeId: recipe.id }] });
    const backup = JSON.parse(JSON.stringify((await api(b).get('/api/backup/export')).body));
    const before = lastId();
    const res = await api().post('/api/backup/import').send(only(backup, ['week_planner_items']));
    assert.equal(res.status, 400);
    assert.deepEqual(entriesAfter(before, 'patient_id = ?', patient.id), []);
});

test('cambiar solo una meta manual del paciente deja entrada con la meta', async () => {
    const patient = await createPatient({ firstName: 'Meta', lastName: 'Manual' });
    db.prepare('INSERT INTO patient_targets (patient_id, target_key, target, updated_at) VALUES (?, ?, ?, ?)').run(patient.id, 'protein', 100, NOW);
    const backup = JSON.parse(JSON.stringify((await api().get('/api/backup/export')).body));
    backup.tables.patient_targets.find(t => t.patient_id === patient.id && t.target_key === 'protein').target = 150;
    const before = lastId();
    assert.equal((await api().post('/api/backup/import').send(only(backup, ['patient_targets']))).status, 200);
    const entry = entriesAfter(before, "entity = 'patient' AND patient_id = ?", patient.id)[0];
    assert.ok(entry, 'entrada del paciente');
    assert.deepEqual(JSON.parse(entry.changes).metas, [[{ target_key: 'protein', target: 100 }], [{ target_key: 'protein', target: 150 }]]);
});

test('cambiar solo results_json de una evaluación deja entrada con una huella, sin volcar el JSON', async () => {
    const patient = await createPatient({ firstName: 'Evalúa', lastName: 'Resultado' });
    db.prepare(`INSERT INTO patient_evaluations (id, org_id, patient_id, evaluation_date, engine_version, input_json, results_json,
        selected_equation_id, selected_equation_version, selected_source_json, target_kcal, confirmed_at, created_at)
        VALUES ('eval-r1', ?, ?, '2026-11-01', 'v1', '{"weight":80}', '{"selected":{"totalKcal":2000}}', 'eq', '1', '{}', 2000, ?, ?)`)
        .run(admin.orgId, patient.id, NOW, NOW);
    const backup = JSON.parse(JSON.stringify((await api().get('/api/backup/export')).body));
    backup.tables.patient_evaluations.find(e => e.id === 'eval-r1').results_json = '{"selected":{"totalKcal":2600}}';
    const before = lastId();
    assert.equal((await api().post('/api/backup/import').send(backup)).status, 200);
    const entry = entriesAfter(before, "entity = 'evaluation' AND entity_id = 'eval-r1'")[0];
    assert.ok(entry, 'entrada de la evaluación');
    const changes = JSON.parse(entry.changes);
    assert.equal(changes.results_huella.length, 2);
    assert.notEqual(changes.results_huella[0], changes.results_huella[1]);
    assert.ok(!entry.changes.includes('2600'), 'el JSON de resultados no va al historial');
});

test('un renglón de recibo que cambia de recibo deja entrada en el recibo de origen y en el de destino', async () => {
    const make = async (name) => {
        const patient = await createPatient({ firstName: name, lastName: 'Mueve' });
        const client = (await api().post(`/api/patients/${patient.id}/sync-to-billing`)).body.data;
        const invoice = (await api().post('/billing-api/invoices').send({ clientId: client.id, items: [{ description: `Consulta ${name}`, unitPrice: 1000 }] })).body.data;
        return { patient, invoice };
    };
    const one = await make('Origen');
    const two = await make('Destino');
    const backup = JSON.parse(JSON.stringify((await api().get('/api/backup/export')).body));
    const line = backup.tables.billing_invoice_items.find(i => i.invoice_id === one.invoice.id);
    line.invoice_id = two.invoice.id;
    const before = lastId();
    assert.equal((await api().post('/api/backup/import').send(only(backup, ['billing_invoice_items']))).status, 200);
    for (const { patient, invoice } of [one, two]) {
        const entry = entriesAfter(before, "entity = 'invoice' AND entity_id = ?", invoice.id)[0];
        assert.ok(entry, `entrada del recibo ${invoice.id}`);
        assert.equal(entry.patient_id, patient.id);
    }
});
