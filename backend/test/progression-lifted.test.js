const { test } = require('node:test');
const assert = require('node:assert/strict');
const { suggest } = require('../src/lib/progression');

// Same window as progression.test.js: six completed sessions, all easy
const TODAY = '2026-10-28';
const SESSIONS = [
    ['2026-10-14', 'wed'], ['2026-10-16', 'fri'], ['2026-10-19', 'mon'],
    ['2026-10-21', 'wed'], ['2026-10-23', 'fri'], ['2026-10-26', 'mon']
];

function fixture(overrides = {}) {
    const item = { kind: 'exercise', refId: 'squat', name: 'Sentadilla', sets: 3, reps: 10, weightKg: 20, ...overrides };
    const plan = { createdAt: '2026-09-01T12:00:00Z', activityPlan: {
        monday: [{ ...item, id: 'mon' }], wednesday: [{ ...item, id: 'wed' }], friday: [{ ...item, id: 'fri' }]
    } };
    const checks = SESSIONS.map(([date, itemId]) => ({ date, itemId, doneAt: `${date}T12:00:00Z`, effort: 'easy' }));
    return { plan, checks, today: TODAY };
}

// Done series of one day, as set_logs gives them to the repo
const day = (date, sets) => sets.map(([reps, weightKg]) => ({ date, reps, weightKg, minutes: null }));

test('sin series, la sugerencia es la de siempre: sobre el objetivo del plan', () => {
    const [plain] = suggest(fixture());
    const [empty] = suggest({ ...fixture(), performed: {} });
    const [other] = suggest({ ...fixture(), performed: { curl: day('2026-10-26', [[12, 8]]) } });
    assert.deepEqual(empty.to, plain.to);
    assert.deepEqual(other.to, plain.to, 'las series de otro ejercicio no cuentan');
    assert.equal(plain.lifted, null);
    assert.equal(plain.to.reps, 12);
});

test('el siguiente paso parte de lo que levantó: 14 reps sobre un objetivo de 10 pasan a 15', () => {
    const [s] = suggest({ ...fixture(), performed: { squat: day('2026-10-26', [[14, 20], [14, 20], [15, 20]]) } });
    assert.equal(s.action, 'increase');
    assert.equal(s.from.reps, 10, 'el from sigue siendo el plan, para que aplicar compare contra la rutina');
    assert.equal(s.to.reps, 15, 'mínimo de las series: 14, más 2, con tope en 15');
    assert.equal(s.to.weightKg, 20, 'el peso no cambia');
    assert.deepEqual(s.lifted, { reps: 14, weightKg: 20 });
    assert.match(s.reason, /Última vez: 14 reps con 20 kg/);
});

test('con las reps al tope, el peso que levantó es la base de los 2,5 kg', () => {
    const input = fixture({ reps: 15 });
    const [s] = suggest({ ...input, performed: { squat: day('2026-10-26', [[15, 25], [15, 25], [15, 25]]) } });
    assert.equal(s.from.weightKg, 20);
    assert.equal(s.to.weightKg, 27.5, '25 que levantó + 2,5');
    assert.equal(s.to.reps, 8, 'vuelve al mínimo del rango con la nueva carga');
});

test('lo que levantó ya es la meta del plan: no hay cambio que proponer', () => {
    const plan = fixture();
    assert.deepEqual(suggest({ ...plan, performed: { squat: day('2026-10-26', [[8, 20], [8, 20]]) } }), [],
        'de 8 reps, +2 llega al objetivo de 10: no hay nada que cambiar');
});

test('se usa el último día con series, no el promedio de la ventana', () => {
    const performed = { squat: [...day('2026-10-19', [[9, 20]]), ...day('2026-10-26', [[14, 20]])] };
    const [s] = suggest({ ...fixture(), performed });
    assert.deepEqual(s.lifted, { reps: 14, weightKg: 20 });
    assert.equal(s.to.reps, 15);
});

test('ejercicio por minutos: los minutos del plan se mantienen; el paso lo decide el plan', () => {
    const input = fixture({ reps: null, weightKg: null, minutes: 30, sets: null });
    const [s] = suggest({ ...input, performed: { squat: [{ date: '2026-10-26', reps: null, weightKg: null, minutes: 40 }] } });
    assert.equal(s.from.minutes, 30);
    assert.equal(s.to.minutes, 35, 'el paso de minutos viene del plan (30 + 20 %), no de lo que hizo');
    assert.equal(s.lifted, null, 'sin reps ni kg no hay carga que leer');
});
