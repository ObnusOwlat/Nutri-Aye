const { test } = require('node:test');
const assert = require('node:assert/strict');
const { suggest } = require('../src/lib/progression');

const TODAY = '2026-10-28';
// The closed window is Oct14..27: Wednesday14/21, Friday16/23, Monday19/26.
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

test('agrupa refId de todos los días y propone +2 reps con seis sesiones completas', () => {
    const [s] = suggest(fixture());
    assert.equal(s.refId, 'squat');
    assert.equal(s.action, 'increase');
    assert.equal(s.from.reps, 10);
    assert.equal(s.to.reps, 12);
    assert.deepEqual(s.stats, { expected: 6, done: 6, easy: 6, hard: 0 });
    assert.match(s.reason, /2 semanas completas \(6\/6\)/);
});

test('ventana inclusiva hoy-14..hoy-1; hoy, marcas viejas y de otro ítem no cuentan', () => {
    const input = fixture();
    const missing = input.checks.slice(1);
    const outside = [
        { date: TODAY, itemId: 'wed', doneAt: TODAY, effort: 'easy' },
        { date: '2026-10-12', itemId: 'mon', doneAt: '2026-10-12', effort: 'easy' },
        { date: '2026-10-14', itemId: 'ajeno', doneAt: '2026-10-14', effort: 'easy' }
    ];
    assert.deepEqual(suggest({ ...input, checks: [...missing, ...outside] }), []);
    assert.equal(suggest(input)[0].stats.done, 6, 'el día14 sí cuenta');
    assert.equal(suggest({ ...input, checks: [...input.checks, ...input.checks] })[0].stats.done, 6, 'no duplica sesiones');
});

test('sin datos no hay sugerencias y sin esfuerzo explícito se interpreta justo', () => {
    assert.deepEqual(suggest({ today: TODAY }), []);
    assert.deepEqual(suggest({ plan: {}, today: TODAY }), []);
    const input = fixture();
    assert.deepEqual(suggest({ ...input, checks: [] }), []);
    assert.deepEqual(suggest({ ...input, checks: input.checks.map(c => ({ ...c, effort: null })) }), []);
    assert.deepEqual(suggest({ ...input, checks: input.checks.map(c => ({ ...c, doneAt: null })) }), []);
});

test('mayoría fácil es estricta; cualquier hard impide subir y mantener es opcional', () => {
    const input = fixture();
    const tied = input.checks.map((c, i) => ({ ...c, effort: i < 3 ? 'easy' : 'ok' }));
    assert.deepEqual(suggest({ ...input, checks: tied }), []);
    assert.equal(suggest({ ...input, checks: tied, settings: { showMaintain: true } })[0].action, 'maintain');
    const four = tied.map((c, i) => ({ ...c, effort: i < 4 ? 'easy' : 'ok' }));
    assert.equal(suggest({ ...input, checks: four })[0].to.reps, 12);
    four[5].effort = 'hard';
    assert.deepEqual(suggest({ ...input, checks: four }), []);
});

test('bajar tiene prioridad con dos hard y menos de50%; respeta piso y mínimo de una serie', () => {
    const input = fixture({ reps: 9 });
    const hard = input.checks.slice(0, 2).map(c => ({ ...c, effort: 'hard' }));
    const [lower] = suggest({ ...input, checks: hard });
    assert.equal(lower.action, 'decrease');
    assert.equal(lower.to.reps, 8);
    const floor = fixture({ reps: 8, sets: 3 });
    assert.equal(suggest({ ...floor, checks: hard })[0].to.sets, 2);
    assert.deepEqual(suggest({ ...fixture({ reps: 8, sets: 1 }), checks: hard }), []);
    assert.deepEqual(suggest({ ...input, checks: [...hard, input.checks[2]] }), [], '50% no es menor al50%');
});

test('respeta rangos del consultorio y del ítem, sin pasarse del tope', () => {
    assert.equal(suggest(fixture({ reps: 14 }))[0].to.reps, 15);
    assert.equal(suggest({ ...fixture({ reps: 9 }), settings: { minReps: 6, maxReps: 10 } })[0].to.reps, 10);
    const input = fixture({ reps: 14, minReps: 12, maxReps: 16 });
    assert.equal(suggest({ ...input, settings: { minReps: 6, maxReps: 10 } })[0].to.reps, 16);
    assert.throws(() => suggest({ ...input, settings: {}, plan: fixture({ minReps: 20, maxReps: 8 }).plan }), RangeError);
});

test('al tope sube 2,5 kg con cualquier carga y vuelve al piso', () => {
    for (const [weightKg, expected] of [[20, 22.5], [50, 52.5], [51, 53.5], [55, 57.5], [60, 62.5]]) {
        const [s] = suggest(fixture({ reps: 15, weightKg }));
        assert.equal(s.to.weightKg, expected);
        assert.equal(s.to.reps, 8);
        assert.equal(s.to.sets, 3);
    }
    assert.deepEqual(suggest(fixture({ reps: 15, weightKg: 500 })), [], 'no supera la validación de carga del plan');
});

test('peso corporal al tope agrega serie hasta5 y reinicia reps; cero kg no es carga', () => {
    for (const weightKg of [null, 0]) {
        const [s] = suggest(fixture({ reps: 15, sets: 4, weightKg }));
        assert.equal(s.to.sets, 5);
        assert.equal(s.to.reps, 8);
    }
    assert.deepEqual(suggest(fixture({ reps: 15, sets: 5, weightKg: null })), []);
});

test('por tiempo agrega como máximo5 minutos y20%, sin superar600min', () => {
    for (const [minutes, expected] of [[10, 12], [20, 24], [25, 30], [30, 35], [599, 600]]) {
        const [s] = suggest(fixture({ kind: 'activity', reps: null, sets: null, weightKg: null, minutes }));
        assert.equal(s.to.minutes, expected);
    }
    assert.deepEqual(suggest(fixture({ minutes: 600 })), []);
});

test('no repite decisiones aplicadas/editadas/descartadas en14 días, sí después', () => {
    const input = fixture();
    for (const status of ['applied', 'edited', 'dismissed']) {
        const decision = { refId: 'squat', status, decidedAt: '2026-10-14T12:00:00Z' };
        assert.deepEqual(suggest({ ...input, settings: { decisions: [decision] } }), []);
        assert.equal(suggest({ ...input, settings: { decisions: [{ ...decision, decidedAt: '2026-10-13' }] } }).length, 1);
    }
    for (const decision of [
        { refId: 'otro', status: 'applied', decidedAt: TODAY },
        { refId: 'squat', status: 'pending', decidedAt: TODAY },
        { refId: 'squat', status: 'applied', decidedAt: '2026-10-29' }
    ]) assert.equal(suggest({ ...input, settings: { decisions: [decision] } }).length, 1);
});

test('avisa cambio de peso profesional ±5% sin cambiar reps ni usar pesos del portal', () => {
    for (const weight of [95, 105]) {
        const input = fixture();
        const weightHistory = [
            { date: '2026-08-31', weight: 100, source: 'consultorio' },
            { date: '2026-10-25', weight, source: 'consultorio' },
            { date: '2026-10-27', weight: 150, source: 'portal' }
        ];
        const [s] = suggest({ ...input, checks: [], weightHistory });
        assert.equal(s.action, 'review');
        assert.deepEqual(s.from, s.to);
        assert.match(s.warning, /Revisá la rutina.*5 %/);
    }
    const input = fixture();
    assert.deepEqual(suggest({ ...input, checks: [], weightHistory: [
        { date: '2026-08-31', weight: 100 }, { date: '2026-10-25', weight: 104.9 }
    ] }), []);
    assert.equal(suggest({ ...input, weightHistory: [{ date: TODAY, weight: 110 }] })[0].warning, null, 'sin peso inicial no inventa cambio');
});

test('acepta marcas SQL, nunca muta datos y no combina prescripciones distintas de un refId', () => {
    const input = fixture();
    input.checks = input.checks.map(c => ({ date: c.date, item_id: c.itemId, done_at: c.doneAt, effort: c.effort }));
    const before = structuredClone(input);
    assert.equal(suggest(input)[0].to.reps, 12);
    assert.deepEqual(input, before);
    input.plan.activityPlan.friday[0].reps = 11;
    assert.deepEqual(suggest(input), []);
    assert.throws(() => suggest({ ...fixture(), today: '2026-02-30' }), RangeError);
});
