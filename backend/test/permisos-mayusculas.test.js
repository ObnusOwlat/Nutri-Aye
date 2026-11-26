const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, admin, sessionFor } = require('./helpers');
const { isAllowed } = require('../src/lib/permissions');

// Express routes without regard to upper and lower case, and the permission rules must see the same path.
// Every variant of an admin-only path, sent as reception or as nutricionista, must be refused: 403, or 404
// when the router does not find it. Never the handler's answer.
const reception = sessionFor('recepcion', admin.orgId);
const nutritionist = sessionFor('nutricionista', admin.orgId);

const variants = (adminId) => [
    ['canónica', `/api/users/${adminId}/reset-password`],
    ['mayúsculas en users', `/api/Users/${adminId}/reset-password`],
    ['mayúsculas en todo', `/API/USERS/${adminId}/RESET-PASSWORD`],
    ['u codificada', `/api/%75sers/${adminId}/reset-password`],
    ['barra doble', `//api/users/${adminId}/reset-password`],
    ['barra final', `/api/users/${adminId}/reset-password/`]
];

for (const [who, session] of [['recepción', reception], ['nutricionista', nutritionist]]) {
    test(`${who}: no llega al reset de clave del admin por ninguna variante de la ruta`, async () => {
        for (const [name, url] of variants(admin.userId)) {
            const res = await api(session).post(url);
            assert.ok([403, 404].includes(res.status), `${name} (${url}) dio ${res.status}`);
            assert.equal(res.body.data?.temporaryPassword, undefined, `${name} devolvió una clave temporal`);
        }
    });

    test(`${who}: la actividad y la lista de usuarios tampoco se leen con mayúsculas o barra final`, async () => {
        for (const url of ['/api/Activity', '/API/activity', '/api/activity/', '/api/Users', '/api/users/']) {
            const res = await api(session).get(url);
            assert.ok([403, 404].includes(res.status), `${url} dio ${res.status}`);
        }
    });

    test(`${who}: no edita usuarios con la ruta en mayúsculas`, async () => {
        const res = await api(session).put(`/api/Users/${admin.userId}`).send({ name: 'Cambiado' });
        assert.ok([403, 404].includes(res.status), `dio ${res.status}`);
    });
}

test('el admin sigue usando las rutas canónicas', async () => {
    assert.equal((await api(admin).get('/api/users')).status, 200);
    assert.equal((await api(admin).get('/api/activity')).status, 200);
});

test('isAllowed decide sobre la ruta normalizada: mayúsculas, codificación, barras', () => {
    assert.equal(isAllowed('recepcion', 'GET', '/API/Activity'), false);
    assert.equal(isAllowed('recepcion', 'GET', '/%61pi/activity'), false);
    assert.equal(isAllowed('recepcion', 'GET', '//api//users/'), false);
    assert.equal(isAllowed('nutricionista', 'POST', '/Api/Users/x/Reset-Password'), false);
    assert.equal(isAllowed('recepcion', 'GET', '/%ZZ'), false, 'una ruta que no decodifica se niega');
    assert.equal(isAllowed('admin', 'GET', '/API/Users'), true);
    assert.equal(isAllowed('recepcion', 'GET', '/api/patients'), true);
});

test('sin sesión, una variante en mayúsculas pide login: no llega al handler', async () => {
    const res = await api(null).get('/API/Activity');
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'UNAUTHENTICATED');
});

test('el ciclo de semanas del paciente lo cambia solo el equipo clínico; recepción lo puede leer', () => {
    assert.equal(isAllowed('recepcion', 'PUT', '/api/patients/abc/cycle'), false);
    assert.equal(isAllowed('nutricionista', 'PUT', '/api/patients/abc/cycle'), true);
    assert.equal(isAllowed('admin', 'PUT', '/api/patients/abc/cycle'), true);
    assert.equal(isAllowed('recepcion', 'GET', '/api/patients/abc/cycle'), true);
    assert.equal(isAllowed('recepcion', 'POST', '/api/planner/abc/copy'), false);
});
