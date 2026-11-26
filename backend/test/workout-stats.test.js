const { test } = require('node:test');
const assert = require('node:assert/strict');
const { volume, bestSet, e1rm, records } = require('../src/lib/workout-stats');
const set = (refId, weightKg, reps, extra = {}) => ({ refId, weightKg, reps, ...extra });

test('volume uses actual load and reps; SQL fields, bodyweight and incomplete sets', () => {
    assert.equal(volume([set('a', 20, 12), { ref_id: 'a', weight_kg: 22.5, reps: 10 },
        set('a', 0, 15), set('a', 40, 10, { done: false }),
        set('a', 40, 10, { done_at: null }), set('a', 40, 10, { doneAt: null }),
        set('a', -1, 10), set('a', 20, 0), set('a', 20, 1.5), null]), 465);
    assert.equal(volume([]), 0);
    assert.equal(volume({ sets: [set('a', 10, 10)] }), 100);
});
test('Epley boundary and invalid numbers', () => {
    assert.equal(e1rm(30, 12), 42);
    assert.equal(e1rm(30, 1), 31.000000000000004);
    for (const [w, r] of [[30, 13], [0, 10], [-1, 10], [20, 0], [20, 2.5], [NaN, 5], [501, 5]]) {
        assert.equal(e1rm(w, r), null);
    }
});
test('bestSet ranks by valid estimated 1RM and never mutates inputs', () => {
    const sets = Object.freeze([Object.freeze(set('a', 30, 12)), Object.freeze(set('a', 35, 3)), set('a', 50, 15)]);
    assert.deepEqual(bestSet(sets), sets[0]);
    assert.notEqual(bestSet(sets), sets[0]);
    assert.equal(bestSet([set('a', 20, 15)]), null);
    assert.equal(bestSet([]), null);
});
test('records compare same exercise and same load; ties are not records', () => {
    const history = [{ sets: [set('a', 20, 12), set('b', 100, 12)] }];
    const session = { sets: [set('a', 20, 13), set('a', 22.5, 10), set('b', 100, 12)] };
    const snapshot = JSON.stringify({ history, session });
    const result = records(history, session);
    assert.deepEqual(result.heaviest, [
        { refId: 'a', value: 22.5, previous: 20, isNew: true },
        { refId: 'b', value: 100, previous: 100, isNew: false }
    ]);
    assert.deepEqual(result.mostRepsAtWeight[0], { refId: 'a', weightKg: 20, value: 13, previous: 12, isNew: true });
    assert.equal(result.bestE1rm.find(r => r.refId === 'a').isNew, true);
    assert.equal(result.bestE1rm.find(r => r.refId === 'b').isNew, false);
    assert.equal(JSON.stringify({ history, session }), snapshot);
});
test('first performance is the baseline, 0 kg is not a heaviest, regressions, empty history and no valid estimate', () => {
    const result = records([], [set('new', 0, 20), set('a', 20, 15)]);
    assert.deepEqual(result.heaviest, [{ refId: 'a', value: 20, previous: null, isNew: false }], 'sin medalla el primer día y 0 kg no cuenta');
    assert.equal(result.mostRepsAtWeight.every(r => r.isNew === false), true);
    assert.deepEqual(result.bestE1rm, []);
    assert.equal(records([set('a', 40, 10)], [set('a', 30, 10)]).heaviest[0].isNew, false);
    assert.deepEqual(records([], []), { heaviest: [], mostRepsAtWeight: [], bestE1rm: [] });
    assert.deepEqual(records([], [set(null, 20, 10)]).heaviest, []);
});
