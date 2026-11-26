// Metas con la evaluación guardada (Ariel, 08/11): manual > evaluación > plan > fórmula. Datos ficticios.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, createPatient } = require('./helpers');

const EVAL = {
    evaluationDate: '2026-11-06', weightKg: 70, heightCm: 180, ageYears: 40, sex: 'male',
    bodyFat: { percent: 20, method: 'bioimpedance', measuredOn: '2026-11-06' },
    waistCm: 90, hipCm: 100, activityFactor: 1.55,
    goal: { kind: 'lose', mode: 'percent', value: 20 }, reference: { bmi: 22, adjust25: true },
    selectedEquation: 'mifflin_st_jeor'
};
const yearsAgo = (n) => `${new Date().getFullYear() - n}-01-01`;
const targets = async (p) => (await api().get(`/api/patients/${p.id}/targets`)).body.data;
const newPatient = (name) => createPatient({
    firstName: name, gender: 'male', dateOfBirth: yearsAgo(40), physicalActivity: { active: true, level: 'moderate' }
});

async function guardar(p) {
    const res = await api().post(`/api/patients/${p.id}/evaluations`).send(EVAL);
    assert.equal(res.status, 201, res.text);
    return res.body.data.targetKcal;
}

test('con evaluación guardada y sin plan ni meta: las kcal son las de la evaluación', async () => {
    const p = await newPatient('EvalSola');
    const kcal = await guardar(p);
    const t = await targets(p);
    assert.equal(t.energy.source, 'evaluation');
    assert.equal(t.energy.kcal, kcal);
});

test('la evaluación gana al plan aunque el plan tenga la meta por defecto de 2000', async () => {
    const p = await newPatient('EvalConPlan');
    const kcal = await guardar(p);
    await api().post(`/api/patients/${p.id}/plans`).send({ name: 'Plan de prueba' });   // daily_target 2000 por defecto
    const t = await targets(p);
    assert.equal(t.energy.source, 'evaluation');
    assert.equal(t.energy.kcal, kcal);
});

test('la meta manual gana a la evaluación', async () => {
    const p = await newPatient('EvalManual');
    await guardar(p);
    await api().put(`/api/patients/${p.id}/targets`).send({ energy: 1800 });
    const t = await targets(p);
    assert.equal(t.energy.source, 'manual');
    assert.equal(t.energy.kcal, 1800);
});

test('sin evaluación, el plan sigue ganando a la fórmula (regresión)', async () => {
    const p = await newPatient('SoloPlan');
    await api().post(`/api/patients/${p.id}/plans`).send({ name: 'Plan', dailyTarget: 2300 });
    const t = await targets(p);
    assert.equal(t.energy.source, 'plan');
    assert.equal(t.energy.kcal, 2300);
});

test('sin evaluación ni plan, la fórmula sigue igual (regresión)', async () => {
    const p = await newPatient('SoloFormula');
    await api().post(`/api/patients/${p.id}/metrics`).send({ weight: 80, height: 180 });
    const t = await targets(p);
    assert.equal(t.energy.source, 'calculated');
});

test('la proteína sigue el peso del perfil, no el de la evaluación', async () => {
    const p = await newPatient('PesoPerfil');
    await api().post(`/api/patients/${p.id}/metrics`).send({ weight: 80, height: 180 });
    await guardar(p);                                   // la evaluación trae 70 kg
    const t = await targets(p);
    assert.equal(t.nutrients[1003].target, 128);        // 1,6 g/kg x 80 kg, como en targets.test.js
});

test('si la evaluación no tiene kcal válidas, cae al plan', async () => {
    const p = await newPatient('EvalSinKcal');
    await api().post(`/api/patients/${p.id}/plans`).send({ name: 'Plan', dailyTarget: 2100 });
    // una evaluación sin ecuación elegida no se guarda: no hay target_kcal que usar
    await api().post(`/api/patients/${p.id}/evaluations`).send({ ...EVAL, selectedEquation: undefined });
    const t = await targets(p);
    assert.equal(t.energy.source, 'plan');
});
