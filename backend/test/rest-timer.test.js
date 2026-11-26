const { test } = require('node:test');
const assert = require('node:assert/strict');
const timer = require('../../frontend/public/portal/rest-timer');
const vm = require('node:vm');
const fs = require('node:fs');

test('deadline survives reload and sleeping phone without ticks', () => {
    const state = timer.start(1000, 60);
    const restored = JSON.parse(JSON.stringify(state));
    assert.equal(timer.remaining(restored, 31500), 29.5);
    assert.equal(timer.remaining(restored, 90000), 0);
    assert.deepEqual(state, { endsAt: 61000, pausedRemaining: null, durationSec: 60 });
});
test('pause is stable, resume uses remaining seconds, repeated resume is harmless', () => {
    const started = Object.freeze(timer.start(1000, 60));
    const paused = Object.freeze(timer.pause(started, 11000));
    assert.equal(timer.remaining(paused, 90000), 50);
    assert.deepEqual(timer.pause(paused, 90000), paused);
    const resumed = timer.resume(paused, 100000);
    assert.equal(resumed.endsAt, 150000);
    assert.deepEqual(timer.resume(resumed, 120000), resumed);
});
test('extend running, paused and expired timers; skip and zero duration', () => {
    const running = timer.start(0, 30);
    assert.equal(timer.remaining(timer.extend(running, 10000, 15), 10000), 35);
    const paused = timer.pause(running, 10000);
    const extended = timer.extend(paused, 90000, 15);
    assert.equal(extended.pausedRemaining, 35);
    assert.equal(extended.durationSec, 45);
    assert.equal(timer.remaining(timer.extend(running, 90000, 15), 90000), 15);
    assert.equal(timer.remaining(timer.skip(), 0), 0);
    assert.equal(timer.remaining(timer.start(0, 0), 0), 0);
    assert.equal(timer.remaining(timer.resume(timer.pause(running, 90000), 100000), 100000), 0);
});
test('reject invalid clock, durations and extensions', () => {
    for (const value of [NaN, Infinity, -1, '60']) {
        assert.throws(() => timer.start(0, value), RangeError);
        assert.throws(() => timer.extend(timer.initialState(), 0, value), RangeError);
    }
    assert.throws(() => timer.start(NaN, 60), RangeError);
    assert.throws(() => timer.remaining(timer.initialState(), Infinity), RangeError);
});
test('loads as a browser script without Node or DOM', () => {
    const context = vm.createContext({});
    vm.runInContext(fs.readFileSync(require.resolve('../../frontend/public/portal/rest-timer'), 'utf8'), context);
    assert.equal(context.RestTimer.remaining(context.RestTimer.start(0, 5), 1000), 4);
});

test('el cronómetro va en el ejercicio que se está haciendo: el último que tocó, y si ya terminó, el siguiente con series pendientes', () => {
    const cards = (pending) => ['a', 'b', 'c'].map(id => ({ id, pending: pending.includes(id) }));
    assert.equal(timer.ownerOf(cards(['a', 'b', 'c']), 'a'), 'a', 'sigue en el que tiene series pendientes');
    assert.equal(timer.ownerOf(cards(['b', 'c']), 'a'), 'b', 'terminó a: pasa al siguiente');
    assert.equal(timer.ownerOf(cards(['a', 'c']), 'c'), 'c', 'hace c antes que a: va con c');
    assert.equal(timer.ownerOf(cards(['b']), null), 'b', 'tras recargar: el primero con pendientes');
    assert.equal(timer.ownerOf(cards([]), 'c'), 'c', 'todo hecho: queda en el último que tocó');
    assert.equal(timer.ownerOf(cards([]), null), 'c', 'todo hecho y sin dato: el último');
    assert.equal(timer.ownerOf([], null), null);
});

test('R89-01: al terminar B con A y C pendientes el reloj va a C (el siguiente de B), y solo sin siguientes vuelve a A', () => {
    const cards = (pending) => ['a', 'b', 'c'].map(id => ({ id, pending: pending.includes(id) }));
    assert.equal(timer.ownerOf(cards(['a', 'c']), 'b'), 'c');
    assert.equal(timer.ownerOf(cards(['a']), 'b'), 'a', 'no queda nada después de b: vuelve al pendiente anterior');
    assert.equal(timer.ownerOf(cards(['a', 'b', 'c']), 'b'), 'b', 'si b sigue con series, el reloj sigue en b');
});

test('R89-02: después de la última serie de toda la rutina no hay descanso que empezar', () => {
    const cards = (pending) => ['a', 'b'].map(id => ({ id, pending: pending.includes(id) }));
    assert.equal(timer.restAfterSet(cards(['b'])), true);
    assert.equal(timer.restAfterSet(cards([])), false);
    assert.equal(timer.restAfterSet([]), false);
});
