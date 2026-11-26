const { test } = require('node:test');
const assert = require('node:assert/strict');
const { newRecords, bestsOf } = require('../src/lib/workout-summary');

// Rows as set_logs gives them (snake_case, done_at set when the series is done)
const row = (ref_id, reps, weight_kg, done_at = '2026-10-27T10:00:00Z') => ({ ref_id, reps, weight_kg, done_at });
const NAMES = new Map([['squat', 'Sentadilla']]);

test('un peso mayor que en el historial es récord, con el valor anterior', () => {
    const history = [row('squat', 10, 20)];
    const current = [row('squat', 8, 25)];
    const found = newRecords(current, history, NAMES);
    assert.deepEqual(found.find(r => r.kind === 'heaviest'), {
        kind: 'heaviest', refId: 'squat', name: 'Sentadilla', value: 25, previous: 20
    });
});

test('más reps con la misma carga es récord; con otra carga no se compara', () => {
    const history = [row('squat', 10, 20)];
    const found = newRecords([row('squat', 12, 20), row('squat', 15, 15)], history, NAMES)
        .filter(r => r.kind === 'mostRepsAtWeight');
    assert.deepEqual(found, [{ kind: 'mostRepsAtWeight', refId: 'squat', name: 'Sentadilla', value: 12, previous: 10, weightKg: 20 }]);
});

test('el 1RM estimado (Epley) sube con una serie mejor', () => {
    const found = newRecords([row('squat', 5, 30)], [row('squat', 5, 25)], NAMES).find(r => r.kind === 'bestE1rm');
    assert.equal(found.kind, 'bestE1rm');
    assert.equal(found.value, 35, '30 × (1 + 5/30)');
    assert.equal(found.previous, 29.2, '25 × (1 + 5/30) = 29,1667, redondeado');
});

test('la primera vez con un ejercicio es la base, no un récord', () => {
    assert.deepEqual(newRecords([row('squat', 10, 20)], [], NAMES), []);
});

test('un empate no es récord; series sin marca de hecho no cuentan', () => {
    assert.deepEqual(newRecords([row('squat', 10, 20)], [row('squat', 10, 20)], NAMES), []);
    assert.deepEqual(newRecords([row('squat', 10, 30, null)], [row('squat', 10, 20)], NAMES), []);
});

test('el peso corporal (0 kg) nunca es récord de carga', () => {
    assert.deepEqual(newRecords([row('push', 30, 0)], [row('push', 20, 0)], new Map())
        .filter(r => r.kind === 'heaviest'), []);
});

test('cada ejercicio se compara solo con sí mismo', () => {
    const found = newRecords([row('curl', 10, 12)], [row('squat', 10, 40)], NAMES);
    assert.deepEqual(found, []);
});

test('el 1RM de un récord sale con un decimal, no con todos los de la división', () => {
    const found = newRecords([row('squat', 10, 20)], [row('squat', 1, 20)], NAMES).find(r => r.kind === 'bestE1rm');
    assert.equal(found.previous, 20.7, 'antes: 20 × (1 + 1/30) = 20,6667, redondeado a 20,7');
    assert.equal(found.value, 26.7, 'ahora: 20 × (1 + 10/30) = 26,6667, redondeado a 26,7');
});

// Rows as the repo gives them: finished sessions, oldest first
const set = (date, ref_id, reps, weight_kg, item_name = 'Sentadilla') => ({ date, ref_id, reps, weight_kg, item_name });

test('mejores marcas de todos los tiempos, con el día en que se hicieron', () => {
    const [best] = bestsOf([
        set('2026-10-01', 'squat', 10, 20),
        set('2026-10-08', 'squat', 8, 30),
        set('2026-10-15', 'squat', 12, 30),
        set('2026-10-22', 'squat', 5, 40)
    ]);
    assert.equal(best.name, 'Sentadilla');
    assert.deepEqual(best.heaviest, { value: 40, reps: 5, date: '2026-10-22' });
    assert.deepEqual(best.mostReps, { value: 12, weightKg: 30, date: '2026-10-15' });
    assert.equal(best.bestE1rm.value, 46.7, '40 × (1 + 5/30) = 46,67');
    assert.equal(best.bestE1rm.date, '2026-10-22');
});

test('un empate se queda con el primer día; cada ejercicio va por separado', () => {
    const found = bestsOf([set('2026-10-01', 'squat', 10, 20), set('2026-10-08', 'squat', 10, 20), set('2026-10-08', 'curl', 12, 8, 'Curl')]);
    assert.equal(found.length, 2);
    assert.equal(found.find(b => b.refId === 'squat').heaviest.date, '2026-10-01');
    assert.equal(found.find(b => b.refId === 'curl').mostReps.value, 12);
});

test('el peso corporal no es mejor peso; reps o kg inválidos no cuentan', () => {
    const [best] = bestsOf([set('2026-10-01', 'push', 30, 0, 'Flexiones'), set('2026-10-02', 'push', 0, 20, 'Flexiones'), set('2026-10-03', 'push', 15, 600, 'Flexiones')]);
    assert.equal(best.heaviest, null);
    assert.equal(best.mostReps.value, 30);
    assert.equal(best.bestE1rm, null, 'con 0 kg no hay estimación');
});

test('sin series válidas no hay mejores marcas', () => {
    assert.deepEqual(bestsOf([]), []);
});
