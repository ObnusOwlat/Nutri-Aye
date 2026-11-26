// Pedidos grandes: el cuerpo se lee después de comprobar origen y sesión, con un tope según quién lo manda y a qué ruta;
// las listas se cuentan antes de que zod las recorra; la migración y el respaldo no se dejan congelar el servidor.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { api, app, admin, sessionFor } = require('./helpers');
const { checkBackup } = require('../src/backup/serializer');
const { limitFor } = require('../src/middleware/body-limits');

const MB = 1024 * 1024;
const raw = (method, path, cookie, body) => {
    const req = request(app)[method](path).set('Content-Type', 'application/json');
    if (cookie) req.set('Cookie', cookie);
    return req.send(body);
};
const emptyList = (n) => '[' + '{},'.repeat(n - 1) + '{}]';

test('sin sesión no se lee el cuerpo: un JSON roto de 2 MB da 401, no 400 de JSON inválido', async () => {
    const res = await raw('post', '/api/recipes', null, '{' + 'x'.repeat(2 * MB));
    assert.equal(res.status, 401);
});

test('el respaldo de 20 MB solo se lee para el admin: una nutricionista recibe 403 sin que se lea el cuerpo', async () => {
    const nutri = sessionFor('nutricionista');
    const broken = '{' + 'x'.repeat(2 * MB);
    assert.equal((await raw('post', '/api/backup/import', nutri.cookie, broken)).status, 403);
    assert.equal((await raw('post', '/api/migration/browser-data', sessionFor('recepcion').cookie, broken)).status, 403);
    assert.equal((await raw('post', '/api/backup/import', admin.cookie, broken)).status, 400, 'el admin sí: el cuerpo se lee y es JSON roto');
});

test('las rutas sin sesión y el portal tienen un tope chico (64 KB)', async () => {
    const big = JSON.stringify({ email: 'a@ejemplo.com', password: 'x'.repeat(100 * 1024) });
    const login = await raw('post', '/api/auth/login', null, big);
    assert.equal(login.status, 413);
    assert.equal(login.body.code, 'PAYLOAD_TOO_LARGE');
    assert.equal((await raw('put', '/portal-api/checks', null, big)).status, 413);
    const small = await raw('post', '/api/auth/login', null, JSON.stringify({ email: 'a@ejemplo.com', password: 'mala' }));
    assert.equal(small.status, 401, 'un login normal sigue llegando a la ruta');
});

test('una ruta normal con sesión admite hasta 512 KB; la ficha con foto y la configuración de PDF con logo, hasta 1 MB', async () => {
    const tooBig = await raw('post', '/api/recipes', admin.cookie, JSON.stringify({ name: 'Flan', notes: 'n'.repeat(600 * 1024) }));
    assert.equal(tooBig.status, 413);
    const edge = await raw('post', '/api/recipes', admin.cookie, JSON.stringify({ name: 'Flan', notes: 'n'.repeat(400 * 1024) }));
    assert.notEqual(edge.status, 413, 'una factura o una actividad válidas de 330 KB entran');
    const photo = 'data:image/jpeg;base64,' + 'A'.repeat(480000);
    const patient = await api().post('/api/patients').send({ firstName: 'Ana', lastName: 'Pérez', photo });
    assert.equal(patient.status, 201, 'una foto de 480.000 caracteres entra');
    assert.equal((await api().put('/billing-api/company').send({ name: 'Consultorio Ficticio' })).status, 200);
    const logo = await api().put('/billing-api/pdf-config').send({ includeLogo: true, logoB64: 'data:image/png;base64,' + 'A'.repeat(480000) });
    assert.equal(logo.status, 200, 'el logo grande entra');
});

test('una lista de más de 1.000 elementos da 413 claro antes de que zod la recorra', async () => {
    const res = await raw('post', '/api/recipes', admin.cookie, `{"name":"Flan","category":"lunch","ingredients":${emptyList(1500)}}`);
    assert.equal(res.status, 413);
    assert.equal(res.body.code, 'PAYLOAD_TOO_LARGE');
    assert.match(res.body.error, /ingredients|alimentos/i);
    const ok = await api().post('/api/recipes').send({ name: 'Flan', category: 'lunch', ingredients: [{ ingredientId: 'no-existe', grams: 100 }] });
    assert.notEqual(ok.status, 413, 'una lista normal sigue pasando a la validación de siempre');
});

test('la migración con más de 50.000 filas se rechaza con 413; con menos entra', async () => {
    const nutri = sessionFor('nutricionista');
    const many = await raw('post', '/api/migration/browser-data', nutri.cookie, `{"ingredients":${emptyList(30000)},"recipes":${emptyList(30000)}}`);
    assert.equal(many.status, 413);
    assert.equal(many.body.code, 'PAYLOAD_TOO_LARGE');
    const few = await raw('post', '/api/migration/browser-data', nutri.cookie, `{"ingredients":${emptyList(100)}}`);
    assert.equal(few.status, 200);
});

test('checkBackup deja de recorrer filas al llegar a 20 errores', () => {
    let reads = 0;
    const rows = new Proxy([], {
        get(target, key) {
            if (key === 'length') return 1000000;
            if (typeof key === 'string' && /^\d+$/.test(key)) { reads++; return {}; }
            return Reflect.get(target, key);
        }
    });
    const problems = checkBackup({ format: 'nutri-aye-backup', version: 6, tables: { ingredients: rows } });
    assert.equal(problems.length, 20);
    assert.ok(reads < 200, `recorrió ${reads} filas`);
});

// Legitimate big bodies keep going in: 3 MB is over the normal limits (256 KB, 1 MB) and under the 20 MB of these routes
test('un respaldo y una migración legítimos de 3 MB entran', async () => {
    const stamp = '2026-01-01T00:00:00Z';
    const foods = (prefix, shape) => Array.from({ length: 16000 }, (_, i) => shape(`${prefix}${i}`));
    const backupRows = foods('r', id => ({ id, name: 'Alimento ficticio', category_id: 'mixed', unit_id: 'gram', source: 'user', created_at: stamp, updated_at: stamp }));
    const backup = JSON.stringify({ format: 'nutri-aye-backup', version: 6, tables: { ingredients: backupRows } });
    assert.ok(backup.length > 2 * MB, `el respaldo mide ${backup.length}`);
    const restored = await raw('post', '/api/backup/import', admin.cookie, backup);
    assert.equal(restored.status, 200, JSON.stringify(restored.body));
    const browser = JSON.stringify({ ingredients: foods('m', id => ({ id, name: 'Alimento ficticio', category: 'mixed', kcal: 100, source: 'user' })) });
    assert.ok(browser.length > 1 * MB);
    const migrated = await raw('post', '/api/migration/browser-data', sessionFor('nutricionista').cookie, browser);
    assert.equal(migrated.status, 200, JSON.stringify(migrated.body));
});

test('con varias cargas grandes a la vez, las que pasan de 3 en curso reciben 429 y las demás terminan', async () => {
    const nutri = sessionFor('nutricionista');
    const body = JSON.stringify({ ingredients: Array.from({ length: 12000 }, (_, i) => ({ id: `p${i}`, name: 'Alimento ficticio', category: 'mixed', kcal: 100, source: 'user' })) });
    const results = await Promise.all(Array.from({ length: 10 }, () => raw('post', '/api/migration/browser-data', nutri.cookie, body)));
    const busy = results.filter(r => r.status === 429);
    assert.ok(busy.length > 0, `estados: ${results.map(r => r.status)}`);
    assert.equal(busy[0].body.code, 'BUSY');
    assert.ok(results.some(r => r.status === 200), 'las primeras terminan');
    assert.equal((await raw('post', '/api/migration/browser-data', nutri.cookie, '{"ingredients":[]}')).status, 200, 'después vuelve a andar');
});

test('cada ruta cae en su tope: fotos de etiquetas con 20 MB, carga de alimentos con 5 MB, el portal con 64 KB, los planes con 2 MB', () => {
    const who = { auth: { role: 'admin' } };
    const cases = [
        ['/api/label-scans', who, 'big'], ['/api/label-scans/abc/retry', who, 'big'], ['/api/backup/import', who, 'big'],
        ['/api/migration/browser-data', who, 'big'], ['/api/ingredients/bulk', who, 'foods'], ['/api/patients', who, 'image'],
        ['/api/patients/p1', who, 'image'], ['/api/patients/p1/metrics', who, 'normal'], ['/billing-api/pdf-config', who, 'image'],
        ['/billing-api/invoices', who, 'normal'], ['/api/planner/x', who, 'plan'], ['/api/patients/p1/plans', who, 'plan'], ['/api/patients/p1/plans/q2', who, 'plan'], ['/api/diet-templates', who, 'plan'], ['/api/diet-templates/t1', who, 'plan'], ['/api/day-templates', who, 'normal'],
        ['/portal-api/workout/sets', who, 'small'], ['/platform-api/consultorios', who, 'small'],
        ['/api/auth/login', {}, 'small'], ['/api/backup/import', {}, 'small']
    ];
    for (const [path, req, expected] of cases) assert.equal(limitFor(req, path)[0], expected, path);
});

test('R90-01: los planes (semana del #87, plan del paciente, plantillas de dieta) admiten hasta 2 MB; pasado eso, 413', async () => {
    const week = (bytes) => JSON.stringify({ items: [], pad: 'x'.repeat(bytes) });
    for (const [method, path] of [['put', '/api/planner/x'], ['post', '/api/patients/p1/plans'], ['put', '/api/patients/p1/plans/q2'], ['post', '/api/diet-templates']]) {
        assert.notEqual((await raw(method, path, admin.cookie, week(1.7 * MB))).status, 413, `${method} ${path} con 1,7 MB entra`);
        const over = await raw(method, path, admin.cookie, week(2.2 * MB));
        assert.equal(over.status, 413, `${method} ${path} con 2,2 MB`);
        assert.equal(over.body.code, 'PAYLOAD_TOO_LARGE');
    }
});

test('R90-02: un GET con cuerpo no lo lee: no se parsea ni siquiera en las rutas de 20 MB', async () => {
    const broken = '{' + 'x'.repeat(3 * MB);
    const recepcion = sessionFor('recepcion');
    assert.equal((await raw('get', '/api/migration/browser-data', recepcion.cookie, broken)).status, 404, 'sin ruta GET: 404, no 400 de JSON roto');
    assert.equal((await raw('get', '/api/label-scans', admin.cookie, broken)).status, 200, 'la ruta existe y no lee el cuerpo');
});

test('R90-02: el DELETE que lleva cuerpo (suscripción push del portal) sí lo lee; los demás DELETE no', async () => {
    assert.equal((await raw('delete', '/portal-api/push/subscription', null, '{roto')).status, 400, 'se lee: JSON roto');
    assert.notEqual((await raw('delete', '/api/recipes/no-existe', admin.cookie, '{roto')).status, 400, 'no se lee');
});

test('R90-03: checkBackup deja de mirar tablas al llegar a 20 errores (desconocidas o que no son listas)', () => {
    let reads = 0;
    const names = Array.from({ length: 100000 }, (_, i) => `tabla_${i}`);
    const tables = new Proxy({}, {
        ownKeys: () => names,
        getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
        get: (target, key) => { if (typeof key === 'string' && key.startsWith('tabla_')) reads++; return 1; }
    });
    const problems = checkBackup({ format: 'nutri-aye-backup', version: 6, tables });
    assert.equal(problems.length, 20);
    assert.ok(reads < 100, `leyó ${reads} tablas`);
});

test('R90-04: el tope de la migración cuenta las filas que se generan: las líneas de las recetas y las comidas de los planes', async () => {
    const nutri = sessionFor('nutricionista');
    const lines = Array.from({ length: 1500 }, (_, i) => ({ ingredientId: `i${i}`, grams: 1 }));
    const recipes = Array.from({ length: 40 }, (_, i) => ({ id: `r${i}`, name: 'Receta', ingredients: lines }));
    const res = await raw('post', '/api/migration/browser-data', nutri.cookie, JSON.stringify({ recipes }));
    assert.equal(res.status, 413, '40 recetas de 1.500 líneas son 60.000 filas');
    assert.equal(res.body.code, 'PAYLOAD_TOO_LARGE');
});
