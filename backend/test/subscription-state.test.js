const { test } = require('node:test');
const assert = require('node:assert/strict');
const { effectiveState, canEnable, seatPlan, graceUntilFor } = require('../src/lib/subscription-state');

const subscription = {
    status: 'active', current_period_end: '2026-11-30', grace_until: '2026-12-07',
};
const access = (id, enabledAt, pausedReason = null) => ({
    id, enabledAt, pausedAt: pausedReason ? '2026-10-28' : null, pausedReason,
});

test('sin suscripción es unlimited y conserva las fechas nulas', () => {
    assert.deepEqual(effectiveState({ subscription: null, now: '2026-10-29' }), {
        state: 'unlimited', graceUntil: null, trialEndsAt: null, currentPeriodEnd: null,
    });
});

test('ejemplo del contrato: período vencido dentro de la gracia', () => {
    assert.deepEqual(effectiveState({ subscription, now: '2026-12-02' }), {
        state: 'grace', graceUntil: '2026-12-07', trialEndsAt: null, currentPeriodEnd: '2026-11-30',
    });
});

test('vencimientos inclusivos: pago, gracia y día posterior', () => {
    for (const [now, state] of [
        ['2026-11-30', 'active'], ['2026-12-01', 'grace'],
        ['2026-12-07', 'grace'], ['2026-12-08', 'paused'],
    ]) assert.equal(effectiveState({ subscription, now }).state, state);
});

test('trial usa su propia fecha, inclusive, sin extenderse por fechas de pago', () => {
    const trial = { ...subscription, status: 'trial', trial_ends_at: '2026-10-29' };
    assert.equal(effectiveState({ subscription: trial, now: '2026-10-29' }).state, 'trial');
    assert.equal(effectiveState({ subscription: trial, now: '2026-10-30' }).state, 'paused');
    assert.equal(effectiveState({ subscription: { status: 'trial' }, now: '2026-10-29' }).state, 'paused');
});

test('suspended gana sobre prueba, pago y gracia vigentes', () => {
    for (const now of ['2026-10-29', '2026-11-30', '2026-12-02']) {
        assert.equal(effectiveState({ subscription: {
            ...subscription, status: 'suspended', trial_ends_at: '2027-01-01',
        }, now }).state, 'suspended');
    }
});

test('estado guardado grace no impide pago vigente; fechas ausentes pausan', () => {
    assert.equal(effectiveState({ subscription: { ...subscription, status: 'grace' }, now: '2026-11-01' }).state, 'active');
    assert.equal(effectiveState({ subscription: { status: 'active' }, now: '2026-11-01' }).state, 'paused');
});

test('canEnable respeta estados, cupo exacto y precedencia del vencimiento', () => {
    for (const state of ['trial', 'active', 'grace']) {
        assert.deepEqual(canEnable({ state, seats: 2, used: 1 }), { ok: true });
        assert.deepEqual(canEnable({ state, seats: 2, used: 2 }), {
            ok: false, error: 'seats_full', seats: 2, used: 2,
        });
        assert.deepEqual(canEnable({ state, seats: null, used: 100 }), { ok: true });
    }
    for (const state of ['paused', 'suspended']) {
        for (const seats of [0, null]) assert.deepEqual(canEnable({ state, seats, used: 0 }), {
            ok: false, error: 'expired', seats, used: 0,
        });
    }
    assert.deepEqual(canEnable({ state: 'unlimited', seats: null, used: 100 }), { ok: true });
    assert.deepEqual(canEnable({ state: 'active', seats: 0, used: 0 }), {
        ok: false, error: 'seats_full', seats: 0, used: 0,
    });
});

test('ejemplo del contrato: pausa el último activado y avisa siete días después', () => {
    const accesses = [access('b', '2026-03-01'), access('c', '2026-05-01'), access('a', '2026-01-01')];
    assert.deepEqual(seatPlan({ accesses, seats: 2, now: '2026-10-29', noticeDays: 7 }), {
        pause: ['c'], reactivate: [], noticeFrom: '2026-11-05',
    });
});

test('reactiva primero los más antiguos por cupo, nunca manual ni ya activos', () => {
    const accesses = [
        access('new', '2026-05-01', 'quota'), access('manual', '2025-01-01', 'manual'),
        access('active', '2026-01-01'), access('old', '2026-02-01', 'quota'),
    ];
    for (const [seats, reactivate] of [[2, ['old']], [3, ['old', 'new']], [null, ['old', 'new']]]) {
        assert.deepEqual(seatPlan({ accesses, seats, now: '2026-10-29', noticeDays: 7 }), {
            pause: [], reactivate, noticeFrom: null,
        });
    }
});

test('cupo cero pausa todos los usados en orden; pausados no cuentan', () => {
    const accesses = [access('a', '2026-01-01'), access('b', '2026-02-01'), access('q', '2026-03-01', 'quota')];
    assert.deepEqual(seatPlan({ accesses, seats: 0, now: '2026-12-31', noticeDays: 1 }), {
        pause: ['b', 'a'], reactivate: [], noticeFrom: '2027-01-01',
    });
});

test('cupo exacto, vacío y sin límite no generan aviso ni pausas', () => {
    for (const [accesses, seats] of [[[], 0], [[access('a', '2026-01-01')], 1], [[access('a', '2026-01-01')], null]]) {
        assert.deepEqual(seatPlan({ accesses, seats, now: '2026-10-29', noticeDays: 7 }), {
            pause: [], reactivate: [], noticeFrom: null,
        });
    }
});

test('suma días de calendario: mes, año, bisiesto y cero días', () => {
    for (const [currentPeriodEnd, graceDays, expected] of [
        ['2026-11-30', 7, '2026-12-07'], ['2026-12-31', 7, '2027-01-07'],
        ['2028-02-28', 1, '2028-02-29'], ['2026-02-28', 1, '2026-03-01'],
        ['2026-10-29', 0, '2026-10-29'],
    ]) assert.equal(graceUntilFor({ currentPeriodEnd, graceDays }), expected);
    assert.equal(effectiveState({ subscription: {
        status: 'active', current_period_end: '2026-12-31', grace_until: '2027-01-07',
    }, now: '2027-01-01' }).state, 'grace');
});

test('entradas congeladas: no muta la fila, el array ni los accesos', () => {
    const row = Object.freeze({ ...subscription });
    effectiveState({ subscription: row, now: '2026-12-02' });
    const accesses = Object.freeze([
        Object.freeze(access('a', '2026-01-01')),
        Object.freeze(access('b', '2026-02-01')),
        Object.freeze(access('q', '2025-01-01', 'quota')),
    ]);
    assert.deepEqual(seatPlan({ accesses, seats: 1, now: '2026-10-29', noticeDays: 0 }), {
        pause: ['b'], reactivate: [], noticeFrom: '2026-10-29',
    });
    assert.deepEqual(seatPlan({ accesses, seats: 3, now: '2026-10-29', noticeDays: 7 }).reactivate, ['q']);
    assert.deepEqual(accesses.map(a => a.id), ['a', 'b', 'q']);
});
