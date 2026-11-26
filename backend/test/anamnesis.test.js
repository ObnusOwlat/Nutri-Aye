const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, admin: owner, createPatient, sessionFor } = require('./helpers');

const path = (id) => `/api/patients/${id}/anamnesis`;

test('a patient without anamnesis gets an empty record and the patient header', async () => {
    const p = await createPatient({ firstName: 'Ana', lastName: 'Pérez', dateOfBirth: '1990-05-01', gender: 'female' });
    const res = await api().get(path(p.id));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.data, {});
    assert.equal(res.body.data.patient.firstName, 'Ana');
    assert.equal(res.body.data.patient.dateOfBirth, '1990-05-01');
    assert.equal(res.body.data.updatedAt, null);
});

test('saving the form keeps its answers and never copies conditions into the record', async () => {
    const p = await createPatient({ gender: 'female' });
    const put = await api().put(path(p.id)).send({
        data: {
            ocupacion: 'Docente', motivo: 'Bajar de peso',
            familia: { diabetes: { presencia: 'si', parentesco: 'Madre' } },
            sustancias: { alcohol: { presencia: 'no' } },
            dieta: { frituras: '3x' }
        }
    });
    assert.equal(put.status, 200);
    assert.equal(put.body.data.data.motivo, 'Bajar de peso');
    assert.equal(put.body.data.data.familia.diabetes.parentesco, 'Madre');
    assert.equal(put.body.data.data.familia.diabetes.presencia, 'si');
    assert.ok(put.body.data.updatedAt);

    const get = await api().get(path(p.id));
    assert.equal(get.body.data.data.dieta.frituras, '3x');
    assert.equal(get.body.data.data.allergies, undefined);
});

test('gineco-obstétricos are kept for a woman and dropped for any other sex', async () => {
    const woman = await createPatient({ gender: 'female' });
    await api().put(path(woman.id)).send({ data: { gineco: { menarca: '12', menstruacion: { oligomenorrea: true } } } });
    assert.equal((await api().get(path(woman.id))).body.data.data.gineco.menarca, '12');

    const man = await createPatient({ firstName: 'Luis', gender: 'male' });
    const saved = await api().put(path(man.id)).send({ data: { motivo: 'Control', gineco: { menarca: '12' } } });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.data.data.gineco, undefined);
    assert.equal(saved.body.data.data.motivo, 'Control');
    assert.equal((await api().get(path(man.id))).body.data.data.gineco, undefined);
});

test('the activity written here is the patient\'s own, and it changes the targets', async () => {
    const p = await createPatient({ gender: 'male', physicalActivity: { active: true, level: 'moderate', goals: 'Correr 5 km' } });
    const before = await api().get(`/api/patients/${p.id}/targets`);
    assert.equal(before.body.data.profile.activityLevel, 'moderate');

    const put = await api().put(path(p.id)).send({ data: {}, physicalActivity: { active: true, level: 'active', types: 'Pesas' } });
    assert.equal(put.status, 200);

    const patient = await api().get(`/api/patients/${p.id}`);
    assert.equal(patient.body.data.physicalActivity.level, 'active');
    assert.equal(patient.body.data.physicalActivity.types, 'Pesas');
    assert.equal(patient.body.data.physicalActivity.goals, 'Correr 5 km', 'goals are merged, not lost');

    const after = await api().get(`/api/patients/${p.id}/targets`);
    assert.equal(after.body.data.profile.activityLevel, 'active');
});

test('allergies and the date of diagnosis live in the patient\'s conditions', async () => {
    const p = await createPatient({});
    const allergy = await api().post(`/api/patients/${p.id}/conditions`).send({
        type: 'allergy', name: 'Alergia al maní', allergens: ['peanuts']
    });
    assert.equal(allergy.status, 201);
    const diagnosed = await api().post(`/api/patients/${p.id}/conditions`).send({
        type: 'condition', name: 'Hipertensión', diagnosedAt: '2024-03-10', medications: 'Enalapril 10 mg'
    });
    assert.equal(diagnosed.body.data.diagnosedAt, '2024-03-10');

    const record = await api().get(path(p.id));
    const names = record.body.data.conditions.map(c => c.name);
    assert.ok(names.includes('Alergia al maní'));
    assert.ok(names.includes('Hipertensión'));

    const cleared = await api().put(`/api/patients/${p.id}/conditions/${diagnosed.body.data.id}`).send({ diagnosedAt: null });
    assert.equal(cleared.body.data.diagnosedAt, null);
    const kept = await api().put(`/api/patients/${p.id}/conditions/${diagnosed.body.data.id}`).send({ severity: 'moderate' });
    assert.equal(kept.body.data.severity, 'moderate');
});

test('every edit goes into the history with the user and the value before', async () => {
    const p = await createPatient({});
    await api().put(path(p.id)).send({ data: { motivo: 'Primera consulta' } });
    await api().put(path(p.id)).send({ data: { motivo: 'Control de peso' } });

    const history = await api().get(`/api/patients/${p.id}/history?limit=200`);
    const entries = history.body.data.filter(e => e.entity === 'anamnesis' && e.action === 'update');
    assert.equal(entries.length, 1);
    assert.deepEqual(entries[0].changes.motivo, ['Primera consulta', 'Control de peso']);
    assert.ok(entries[0].userName);
});

test('the front desk cannot read or write the clinical history', async () => {
    const p = await createPatient({});
    const front = sessionFor('recepcion', owner.orgId);
    assert.equal((await api(front).get(path(p.id))).status, 403);
    assert.equal((await api(front).put(path(p.id)).send({ data: { motivo: 'x' } })).status, 403);
});

test('a patient of another consultorio or a missing one is not found', async () => {
    const p = await createPatient({});
    const other = sessionFor('admin');
    assert.equal((await api(other).get(path(p.id))).status, 404);
    assert.equal((await api().get(path('no-existe'))).status, 404);
});

test('the form must be an object of answers', async () => {
    const p = await createPatient({});
    const res = await api().put(path(p.id)).send({ data: ['no', 'es', 'objeto'] });
    assert.equal(res.status, 400);
});
