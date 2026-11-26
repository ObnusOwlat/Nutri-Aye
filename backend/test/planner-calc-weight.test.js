const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function plannerWith(metrics) {
    const patient = { id: 'p', gender: 'female', dateOfBirth: '1990-01-01' };
    const State = {
        _data: { patients: [patient], patientMetrics: metrics, patientConditions: [] },
        _find: (list, id) => State._data[list].find(row => row.id === id),
        getActivePlan: () => null,
        calculateAge: () => 36,
        calculateBMI: (weight, height) => weight && height ? weight / (height / 100) ** 2 : null,
        getBMICategory: () => 'test', emit: () => {},
        _api: async () => [{ id: 'walk', adult: { met: 3 } }]
    };
    const context = vm.createContext({ State });
    for (const file of ['state/patients.js', 'planner-energy.js']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/public/js', file), 'utf8'), context);
    }
    return { State, planner: vm.runInContext('PlannerEnergy', context) };
}

test('person, energía basal y ejercicios usan peso profesional aunque el portal sea posterior', async () => {
    const { State, planner } = plannerWith([
        { patientId: 'p', date: '2026-10-01', weight: 60, height: 160, source: 'consultorio' },
        { patientId: 'p', date: '2026-10-28', weight: 100, source: 'portal' }
    ]);
    await planner.load();
    const person = planner.person('p');
    assert.equal(person.weight, 60);
    assert.equal(person.height, 160);
    assert.equal(planner.restingEnergy(person), 1259);
    assert.equal(planner.itemKcal({ kind: 'activity', activityId: 'walk', minutes: 30 }, person), 95);
    assert.equal(State.getLatestMetrics('p').weight, 100, 'el seguimiento sigue mostrando el peso reciente');
    assert.equal(State.getLatestMetrics('p').bmi, 60 / 1.6 ** 2, 'no cambia el criterio del IMC');
});

test('sin peso profesional no se calcula energía con el peso del portal', async () => {
    const { planner } = plannerWith([{ patientId: 'p', date: '2026-10-28', weight: 100, source: 'portal' }]);
    await planner.load();
    const person = planner.person('p');
    assert.equal(person.weight, null);
    assert.equal(planner.restingEnergy(person), null);
    assert.equal(planner.itemKcal({ kind: 'activity', activityId: 'walk', minutes: 30 }, person), null);
});
