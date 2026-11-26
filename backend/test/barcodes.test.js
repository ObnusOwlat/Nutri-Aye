// OpenFoodFacts lookups. The network is replaced by a fake: no test calls OFF.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, admin, sessionFor, db } = require('./helpers');
const off = require('../src/lib/off-client');

// The real answer of OFF for Coca-Cola Original (5449000000996), trimmed to what is used
const COCA = {
    code: '5449000000996',
    product_name: 'Coca-Cola Original',
    brands: 'COCA-COLA SERVICES SA/NV',
    ingredients_text: 'Agua carbonatada, azúcar, colorante (E-150d), acidulante (ácido fosfórico), aromas naturales (contiene cafeína).',
    nutriments: {
        'energy-kcal_100g': 42.4, 'energy-kj_100g': 180, proteins_100g: 0, carbohydrates_100g: 10.6,
        sugars_100g: 10.6, fat_100g: 0, 'saturated-fat_100g': 0, sodium_100g: 0, salt_100g: 0
    }
};

// Replaces the network: answers with `body` (or throws when body is an Error). Returns the calls made.
function fakeOff(body) {
    const calls = [];
    off.setFetchForTests(async (url, options) => {
        calls.push({ url, options });
        if (body instanceof Error) throw body;
        if (typeof body === 'string') return new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    return calls;
}

const lookup = (code, session = admin) => api(session).get(`/api/barcodes/${code}`);

test('a product found in OFF becomes a draft per 100 g, with the review always required', async () => {
    const calls = fakeOff({ status: 1, product: COCA });
    const res = await lookup('5449000000001');
    assert.equal(res.status, 200);
    const { status, draft, warnings } = res.body.data;
    assert.equal(status, 'found');
    assert.equal(draft.name, 'Coca-Cola Original');
    assert.equal(draft.brand, 'COCA-COLA SERVICES SA/NV');
    assert.equal(draft.source, 'openfoodfacts');
    assert.equal(draft.barcode, '5449000000001');
    assert.equal(draft.nutrients.kcalPer100g, 42.4);
    assert.equal(draft.nutrients.sugarPer100g, 10.6);
    assert.equal(draft.nutrients.carbsPer100g, 10.6);
    assert.equal(draft.unit, 'gram');
    assert.ok(warnings.some(w => w.level === 'revisar' && /OpenFoodFacts/.test(w.message)), 'los datos comunitarios siempre se revisan');
    assert.equal(warnings.filter(w => w.level === 'bloqueo').length, 0, 'energía, kJ y macros de esta bebida cuadran');
    // Only the barcode leaves the server, with the identifying User-Agent
    assert.match(calls[0].url, /\/api\/v2\/product\/5449000000001\.json/);
    assert.match(calls[0].options.headers['User-Agent'], /NutriAye/);
});

test('mass values come in grams from OFF and are stored in the field unit (sodium in mg)', async () => {
    fakeOff({ status: 1, product: { product_name: 'Sal', nutriments: { 'energy-kcal_100g': 0, sodium_100g: 0.36 } } });
    const { body } = await lookup('5449000000002');
    assert.equal(body.data.draft.nutrients.sodiumPer100g, 360);
});

test('a second lookup of the same barcode is answered from the cache, without calling OFF', async () => {
    const calls = fakeOff({ status: 1, product: COCA });
    await lookup('5449000000003');
    await lookup('5449000000003');
    assert.equal(calls.length, 1);
});

test('a barcode OFF does not know is not_found, and that answer is cached', async () => {
    const calls = fakeOff({ status: 0, status_verbose: 'product not found' });
    const first = await lookup('5449000000004');
    assert.equal(first.body.data.status, 'not_found');
    assert.equal(first.body.data.draft, null);
    await lookup('5449000000004');
    assert.equal(calls.length, 1);
});

test('an outage is "unavailable" and is NOT cached: the next lookup asks again', async () => {
    const calls = fakeOff(new TypeError('fetch failed'));
    const first = await lookup('5449000000005');
    assert.equal(first.body.data.status, 'unavailable');
    assert.equal(first.body.data.draft, null);
    off.setFetchForTests(async (url) => { calls.push({ url }); return new Response(JSON.stringify({ status: 0 }), { status: 200 }); });
    await lookup('5449000000005');
    assert.equal(calls.length, 2);
});

test('OFF maintenance page (HTML instead of JSON) is also "unavailable"', async () => {
    fakeOff('<!DOCTYPE html><title>Page temporarily unavailable</title>');
    const res = await lookup('5449000000006');
    assert.equal(res.body.data.status, 'unavailable');
});

test('a product without energy per 100 g is incomplete: the rest is shown, the energy is typed by hand', async () => {
    fakeOff({ status: 1, product: { product_name: 'Harina', nutriments: { carbohydrates_100g: 76 } } });
    const { body } = await lookup('5449000000007');
    assert.equal(body.data.status, 'incomplete');
    assert.equal(body.data.draft.nutrients.kcalPer100g, undefined);
    assert.equal(body.data.draft.nutrients.carbsPer100g, 76);
    assert.ok(body.data.warnings.some(w => w.field === 'kcal' && /completala a mano/.test(w.message)));
});

test('community garbage is flagged: energy alone with no macros, and impossible energy', async () => {
    fakeOff({ status: 1, product: { product_name: 'Nescafé', nutriments: { 'energy-kcal_100g': 1 } } });
    const alone = await lookup('5449000000008');
    assert.ok(alone.body.data.warnings.some(w => w.level === 'revisar' && /no trae macronutrientes/.test(w.message)));

    fakeOff({ status: 1, product: { product_name: 'Aceite raro', nutriments: { 'energy-kcal_100g': 950, fat_100g: 99 } } });
    const impossible = await lookup('5449000000009');
    assert.ok(impossible.body.data.warnings.some(w => w.field === 'kcal' && w.level === 'bloqueo'));
});

test('the same kJ/kcal and macro checks as a label reading apply to OFF data', async () => {
    fakeOff({ status: 1, product: { product_name: 'Mal cargado', nutriments: { 'energy-kcal_100g': 42.4, 'energy-kj_100g': 300, carbohydrates_100g: 10.6 } } });
    const { body } = await lookup('5449000000010');
    assert.ok(body.data.warnings.some(w => w.field === 'kcal' && w.level === 'bloqueo' && /300 kJ/.test(w.message)));
});

test('a value above 100 g per 100 g is blocked', async () => {
    fakeOff({ status: 1, product: { product_name: 'Absurdo', nutriments: { 'energy-kcal_100g': 100, carbohydrates_100g: 150 } } });
    const { body } = await lookup('5449000000011');
    assert.ok(body.data.warnings.some(w => w.field === 'carbs' && w.level === 'bloqueo'));
});

test('an invalid barcode is refused before any call', async () => {
    const calls = fakeOff({ status: 1, product: COCA });
    assert.equal((await lookup('abc')).status, 400);
    assert.equal((await lookup('123')).status, 400);
    assert.equal(calls.length, 0);
});

test('reception cannot look up barcodes', async () => {
    fakeOff({ status: 1, product: COCA });
    assert.equal((await lookup('5449000000012', sessionFor('recepcion'))).status, 403);
});

test('a food saved from a barcode keeps it, and a later lookup says it is already in the consultorio', async () => {
    fakeOff({ status: 1, product: COCA });
    const saved = await api().post('/api/ingredients').send({
        name: 'Coca-Cola Original', barcode: '5449000000013', source: 'openfoodfacts', kcalPer100g: 42.4
    });
    assert.equal(saved.status, 201);
    assert.equal(saved.body.data.source, 'openfoodfacts');
    assert.equal(saved.body.data.barcode, '5449000000013');

    const again = await lookup('5449000000013');
    assert.deepEqual(again.body.data.existing, { id: saved.body.data.id, name: 'Coca-Cola Original' });
});

test('a barcode is validated when saving a food', async () => {
    assert.equal((await api().post('/api/ingredients').send({ name: 'X', barcode: 'no-es-codigo' })).status, 400);
});

test('the lookup cache is shared: it lives in the table, not in the consultorio', () => {
    const row = db.prepare("SELECT status FROM barcode_cache WHERE barcode = '5449000000003'").get();
    assert.equal(row.status, 'found');
});

test('a vitamin or mineral OFF sends under a name the app does not map is reported by name, not dropped', async () => {
    fakeOff({ status: 1, product: { product_name: 'Cereal', nutriments: { 'energy-kcal_100g': 380, 'vitamin-b3_100g': 0.0013 } } });
    const { body } = await lookup('5449000000014');
    assert.ok(body.data.warnings.some(w => /vitamin-b3_100g/.test(w.message)), 'el nombre desconocido aparece en el aviso');
});

test('the vitamin and mineral keys confirmed on real products are mapped (no warning for them)', async () => {
    const confirmed = { 'vitamin-a_100g': 0.000008, 'vitamin-b12_100g': 6e-8, 'vitamin-b1_100g': 0.00001, 'vitamin-b2_100g': 0.00002,
        'vitamin-b6_100g': 0.00004, 'vitamin-c_100g': 0.002, 'vitamin-e_100g': 0.0124, 'pantothenic-acid_100g': 0.0001,
        'vitamin-k_100g': 0.00001, calcium_100g: 0.1, iron_100g: 0.001, zinc_100g: 0.001 };
    fakeOff({ status: 1, product: { product_name: 'Pesto', nutriments: { 'energy-kcal_100g': 300, ...confirmed } } });
    const { body } = await lookup('5449000000015');
    assert.equal(body.data.warnings.filter(w => /no lo carga/.test(w.message)).length, 0);
    assert.ok(body.data.draft.nutrients.vitaminCPer100g > 0, 'vitamina C convertida de g a mg');
});

test('un producto del catálogo local resuelve sin salir a internet', async () => {
    // Es el punto de todo el catálogo local: con la conexión cortada, el código
    // de barras tiene que seguir funcionando.
    const barcode = '7791234000011';
    db.prepare(`INSERT INTO ingredients (id, org_id, source, barcode, name, brand, category_id, unit_id,
        available_py, created_at, updated_at, kcal_per_100g, carbs_per_100g)
        VALUES ('off-prueba', NULL, 'openfoodfacts', ?, 'Galletita de prueba', 'Marca', 'mixed', 'gram',
        1, datetime('now'), datetime('now'), 450, 70)`).run(barcode);

    // La red falla: si se consultara OFF, esto reventaría.
    off.setFetchForTests(() => { throw new Error('no debería salir a internet'); });

    const res = await api().get(`/api/barcodes/${barcode}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.status, 'found');
    assert.equal(res.body.data.draft.name, 'Galletita de prueba');
    assert.equal(res.body.data.draft.nutrients.kcalPer100g, 450);
    assert.equal(res.body.data.draft.source, 'openfoodfacts');
    assert.ok(res.body.data.warnings.some((w) => w.level === 'revisar'),
        'los datos de OFF siempre piden revisión');
});

test('se puede buscar un producto por su marca, no solo por el nombre', async () => {
    // Los productos de góndola se buscan por marca: en más de mil de ellos el
    // nombre no la menciona ("Green Slim Fit Jugo Natural", marca "Purifru").
    db.prepare(`INSERT INTO ingredients (id, org_id, source, name, brand, category_id, unit_id,
        available_py, created_at, updated_at, kcal_per_100g)
        VALUES ('off-marca', NULL, 'openfoodfacts', 'Jugo Natural de prueba', 'Purifru', 'mixed',
        'gram', 1, datetime('now'), datetime('now'), 32)`).run();

    const res = await api().get('/api/ingredients?search=purifru&scope=catalog');
    assert.equal(res.status, 200);
    assert.ok(res.body.data.some((f) => f.id === 'off-marca'),
        'buscar la marca tiene que encontrar el producto');
});
