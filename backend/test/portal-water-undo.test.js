// Patient portal, water: "Deshacer" is a stack on the server. Each undo takes back the newest tap that is
// still applied, by exactly what that tap applied; it survives a reload and a repeated undo changes nothing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
// portal-helpers first: it sets the in-memory database before the server loads
const { enabledLogin, patientWithWeek, TODAY, shift } = require('./portal-helpers');
const request = require('supertest');
const { app } = require('../server');

const tapId = (n) => `undo-${n}-${Math.random().toString(36).slice(2, 8)}`;
const water = (cookie, body) => request(app).post('/portal-api/water').set('Cookie', cookie).send(body);
const undo = (cookie, id, date = TODAY) => request(app).post('/portal-api/water/undo').set('Cookie', cookie).send({ date, tapId: id });
const progressToday = async (cookie) => (await request(app).get(`/portal-api/progress?from=${shift(-1)}&to=${shift(1)}`).set('Cookie', cookie)).body.data;

test('tres toques y tres deshaceres: la pila baja de a un toque, del último al primero', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'pila-agua@ejemplo.com');
    await water(cookie, { date: TODAY, tapId: tapId('a'), deltaMl: 250 });
    await water(cookie, { date: TODAY, tapId: tapId('b'), deltaMl: 250 });
    const third = await water(cookie, { date: TODAY, tapId: tapId('c'), deltaMl: 500 });
    assert.equal(third.body.data.ml, 1000);
    assert.equal(third.body.data.undoableMl, 500, 'lo próximo a deshacer es el último toque');

    const u1 = await undo(cookie, tapId('u1'));
    assert.deepEqual([u1.body.data.ml, u1.body.data.undoneMl, u1.body.data.undoableMl], [500, 500, 250]);
    const u2 = await undo(cookie, tapId('u2'));
    assert.deepEqual([u2.body.data.ml, u2.body.data.undoneMl, u2.body.data.undoableMl], [250, 250, 250]);
    const u3 = await undo(cookie, tapId('u3'));
    assert.deepEqual([u3.body.data.ml, u3.body.data.undoneMl, u3.body.data.undoableMl], [0, 250, 0]);
    const nothing = await undo(cookie, tapId('u4'));
    assert.deepEqual([nothing.body.data.ml, nothing.body.data.undoneMl], [0, 0], 'con la pila vacía no baja de cero');
});

test('la pila sobrevive a la recarga: el portal lee lo que queda por deshacer desde el servidor', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'recarga-agua@ejemplo.com');
    await water(cookie, { date: TODAY, tapId: tapId('r1'), deltaMl: 250 });
    await water(cookie, { date: TODAY, tapId: tapId('r2'), deltaMl: 500 });
    await undo(cookie, tapId('ru1'));

    const afterReload = await progressToday(cookie);
    assert.equal(afterReload.water.find(w => w.date === TODAY).ml, 250);
    assert.equal(afterReload.undoableMl, 250, 'después de recargar, Deshacer sigue sabiendo qué quitar');
    const day = (await request(app).get(`/portal-api/today?date=${TODAY}`).set('Cookie', cookie)).body.data;
    assert.equal(day.water.undoableMl, 250);
    assert.equal(day.water.ml, 250);

    const again = await undo(cookie, tapId('ru2'));
    assert.equal(again.body.data.ml, 0, 'y el siguiente deshacer quita el toque que quedaba');
});

test('un mismo deshacer repetido (doble toque, reintento) quita una sola vez', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'doble-deshacer@ejemplo.com');
    await water(cookie, { date: TODAY, tapId: tapId('d1'), deltaMl: 250 });
    await water(cookie, { date: TODAY, tapId: tapId('d2'), deltaMl: 250 });
    const id = tapId('dd');
    const first = await undo(cookie, id);
    const repeat = await undo(cookie, id);
    assert.equal(first.body.data.ml, 250);
    assert.equal(repeat.body.data.ml, 250, 'el repetido no quita otro toque');
    assert.equal(repeat.body.data.undoneMl, 250, 'y responde lo mismo que la primera vez');
});

test('deshace lo que el toque realmente aplicó, no el monto del botón (tope de 10 litros)', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'tope-deshacer@ejemplo.com');
    for (const [n, ml] of [[1, 2000], [2, 2000], [3, 2000], [4, 2000], [5, 1500], [6, 2000]]) {
        await water(cookie, { date: TODAY, tapId: tapId(`t${n}`), deltaMl: ml });
    }
    const full = await progressToday(cookie);
    assert.equal(full.water.find(w => w.date === TODAY).ml, 10000);
    assert.equal(full.undoableMl, 500, 'el último toque solo aplicó 500 para llegar a 10 litros');
    const u = await undo(cookie, tapId('tope-u'));
    assert.equal(u.body.data.ml, 9500, 'deshacer quita los 500 que aplicó, no los 2000 del botón');
});

test('deshacer solo en la ventana de anotar, y otro día no se puede deshacer desde hoy', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'ventana-deshacer@ejemplo.com');
    const res = await undo(cookie, tapId('v1'), shift(-3));
    assert.equal(res.status, 400);
});
