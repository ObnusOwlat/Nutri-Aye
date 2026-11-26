// Patient training screen, the pure helpers of the cards (portal-workout-sets.js): how numbers read, what is typed
// is parsed, and the "La vez anterior" line. The DOM itself is checked on the emulated phone (verificador-apps).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadSets() {
    const window = { PortalApi: { el: () => ({}), toast() {} } };
    const context = vm.createContext({ window, document: {}, console });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/public/portal/portal-workout-sets.js'), 'utf8'), context);
    return window.PortalWorkoutSets;
}

const sets = loadSets();

test('los kilos se escriben con coma, y un valor vacío es un guion', () => {
    assert.equal(sets.number(42.5), '42,5');
    assert.equal(sets.number(12), '12');
    assert.equal(sets.number(null), '—');
});

test('lo que escribe la paciente se lee con coma o con punto; lo que no es número da null', () => {
    assert.equal(sets.parse('42,5'), 42.5);
    assert.equal(sets.parse('42.5'), 42.5);
    assert.equal(sets.parse(' 12 '), 12);
    assert.equal(sets.parse(''), null);
    assert.equal(sets.parse('doce'), null);
});

test('"La vez anterior" muestra kilos y repeticiones; una caminata muestra minutos; sin antecedente no muestra nada', () => {
    const squat = { date: '2026-10-27', sets: [{ reps: 10, weightKg: 20 }, { reps: 12, weightKg: 20 }, { reps: 11, weightKg: 20 }] };
    assert.equal(sets.previousLine(squat), 'La vez anterior: 20 kg × 10 · 12 · 11');
    const walk = { date: '2026-10-27', sets: [{ minutes: 30 }] };
    assert.equal(sets.previousLine(walk), 'La vez anterior: 30 min');
    assert.equal(sets.previousLine(null), null);
});
