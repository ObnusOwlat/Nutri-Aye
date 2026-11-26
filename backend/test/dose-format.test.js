const { test } = require('node:test');
const assert = require('node:assert/strict');
const { formatDose } = require('../../frontend/public/js/dose-format');
const vm = require('node:vm');
const fs = require('node:fs');

test('formats strength, cardio, decimal load and partial doses', () => {
    assert.equal(formatDose({ sets: 3, reps: 12, weightKg: 20 }), '3 × 12 · 20 kg');
    assert.equal(formatDose({ minutes: 30 }), '30 min');
    assert.equal(formatDose({ sets: 3, reps: 10, weightKg: 22.5 }), '3 × 10 · 22,5 kg');
    assert.equal(formatDose({ reps: 12 }), '12 reps');
    assert.equal(formatDose({ sets: 3 }), '3 series');
    assert.equal(formatDose({ weightKg: 0, reps: 12 }), '12 reps');
});
test('empty, absent and invalid dose fields never leak into text', () => {
    assert.equal(formatDose(), '');
    assert.equal(formatDose(null), '');
    assert.equal(formatDose({ sets: -1, reps: NaN, minutes: Infinity, weightKg: '<b>' }), '');
    const dose = Object.freeze({ sets: 3, reps: 10 });
    assert.equal(formatDose(dose), '3 × 10');
});
test('browser global matches Node formatter', () => {
    const context = vm.createContext({});
    vm.runInContext(fs.readFileSync(require.resolve('../../frontend/public/js/dose-format'), 'utf8'), context);
    assert.equal(context.DoseFormat.formatDose({ minutes: 30 }), formatDose({ minutes: 30 }));
});
