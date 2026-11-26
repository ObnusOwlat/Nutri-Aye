// Último registro clínico por paciente (08/11): mediciones, seguimiento o evaluación; sin ninguno, la fecha de alta.
// Va dentro de /api/bootstrap (la lista de pacientes). Datos ficticios.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, createPatient } = require('./helpers');

const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const EVAL = (date) => ({
    evaluationDate: date, weightKg: 70, heightCm: 180, ageYears: 40, sex: 'male',
    bodyFat: { percent: 20, method: 'bioimpedance', measuredOn: date },
    waistCm: 90, hipCm: 100, activityFactor: 1.55,
    goal: { kind: 'lose', mode: 'percent', value: 20 }, reference: { bmi: 22, adjust25: true },
    selectedEquation: 'mifflin_st_jeor'
});

async function listaDeBootstrap() {
    const res = await api().get('/api/bootstrap');
    assert.equal(res.status, 200, res.text);
    return res.body.data.patients;
}
const de = (lista, id) => lista.find(p => p.id === id);

test('el último registro es el más reciente entre mediciones, seguimiento y evaluación', async () => {
    const p = await createPatient({ firstName: 'Ultimo', lastName: 'Registro' });
    await api().post(`/api/patients/${p.id}/metrics`).send({ date: daysAgo(50), weight: 80, height: 180 });
    await api().post(`/api/patients/${p.id}/progress`).send({ date: daysAgo(12), weight: 79 });
    await api().post(`/api/patients/${p.id}/evaluations`).send(EVAL(daysAgo(40)));
    const lista = await listaDeBootstrap();
    assert.equal(de(lista, p.id).lastRecordDate, daysAgo(12));
});

test('una evaluación reciente gana a mediciones más viejas', async () => {
    const p = await createPatient({ firstName: 'Eval', lastName: 'Reciente' });
    await api().post(`/api/patients/${p.id}/metrics`).send({ date: daysAgo(90), weight: 80, height: 180 });
    await api().post(`/api/patients/${p.id}/evaluations`).send(EVAL(daysAgo(3)));
    const lista = await listaDeBootstrap();
    assert.equal(de(lista, p.id).lastRecordDate, daysAgo(3));
});

test('sin ningún registro, el último registro es la fecha de alta', async () => {
    const p = await createPatient({ firstName: 'Sin', lastName: 'Registros' });
    const lista = await listaDeBootstrap();
    const alta = de(lista, p.id).createdAt.slice(0, 10);
    assert.equal(de(lista, p.id).lastRecordDate, alta);
});

test('un registro dado de baja no cuenta', async () => {
    const p = await createPatient({ firstName: 'Baja', lastName: 'Medicion' });
    await api().post(`/api/patients/${p.id}/metrics`).send({ date: daysAgo(60), weight: 80, height: 180 });
    const nueva = await api().post(`/api/patients/${p.id}/metrics`).send({ date: daysAgo(1), weight: 81, height: 180 });
    await api().delete(`/api/patients/${p.id}/metrics/${nueva.body.data.id}`);
    const lista = await listaDeBootstrap();
    assert.equal(de(lista, p.id).lastRecordDate, daysAgo(60));
});

test('el campo nuevo no cambia los datos que ya traía la lista', async () => {
    const p = await createPatient({ firstName: 'Campos', lastName: 'Estables', email: 'campos.estables@ejemplo.com' });
    const fila = de(await listaDeBootstrap(), p.id);
    assert.equal(fila.email, 'campos.estables@ejemplo.com');
    assert.equal(fila.status, 'active');
    assert.ok(fila.createdAt);
});
