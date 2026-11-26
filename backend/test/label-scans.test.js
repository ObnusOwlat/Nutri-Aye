// El motor de OCR se reemplaza por uno falso: ningún test abre una imagen ni
// carga los modelos, que tardan y pesan. Lo que el OCR lee de verdad se prueba
// en label-parse-text.test.js, con la salida real sobre una etiqueta.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { api, db, admin, sessionFor } = require('./helpers');
const ocr = require('../src/lib/label-ocr');

const PHOTO = 'A'.repeat(200); // stands in for the base64 of the reduced photo

const DEL_VALLE = {
    product: { name: 'Néctar de manzana', brand: 'del Valle', ingredientsText: 'agua, azúcar, jugo concentrado de manzana' },
    serving: { amount: '200', unit: 'mL' },
    rows: [
        { key: 'energy_kcal', label: 'Valor energético', perServing: '88', unit: 'kcal', dailyValuePct: null, per100: null },
        { key: 'energy_kj', label: 'Valor energético', perServing: '386', unit: 'kJ', dailyValuePct: null, per100: null },
        { key: 'carbs', label: 'Carbohidratos', perServing: '22', unit: 'g', dailyValuePct: null, per100: null },
        { key: 'sugars', label: 'Azúcares totales', perServing: '22', unit: 'g', dailyValuePct: null, per100: null },
        { key: 'fat', label: 'Grasas totales', perServing: '0', unit: 'g', dailyValuePct: null, per100: null },
        { key: 'sodium', label: 'Sodio', perServing: '22', unit: 'mg', dailyValuePct: null, per100: null },
        { key: 'vitamin_a', label: 'Vitamina A', perServing: '200', unit: 'mcg', dailyValuePct: '33', per100: null },
        { key: 'vitamin_c', label: 'Vitamina C', perServing: '45', unit: 'mg', dailyValuePct: '100', per100: null },
        { key: 'vitamin_d', label: 'Vitamina D', perServing: '1,1', unit: 'mcg', dailyValuePct: '22', per100: null }
    ]
};

// Motor falso: devuelve las extracciones en orden. Un Error de la lista se
// lanza, para probar el camino "la foto queda pendiente".
function fakeEngine(answers) {
    const calls = [];
    return Object.assign(async (buffer) => {
        calls.push(buffer);
        const next = answers.shift();
        if (next instanceof Error) throw next;
        return next;
    }, { calls });
}

beforeEach(() => ocr.setEngineForTests(null));

test('with a photo and the network: the label is read into a draft, nothing is saved yet', async () => {
    const fake = fakeEngine([DEL_VALLE]);
    ocr.setEngineForTests(fake);
    const res = await api().post('/api/label-scans').send({ photo: PHOTO, mediaType: 'image/jpeg' });
    assert.equal(res.status, 201);
    const { scan, draft, warnings } = res.body.data;
    assert.equal(scan.status, 'extracted');
    assert.equal(draft.brand, 'del Valle');
    assert.equal(draft.nutrients.kcalPer100g, 44);
    assert.ok(warnings.some(w => w.field === 'kcal' && w.level === 'bloqueo'), 'el kJ/kcal se marca');
    assert.equal(res.body.data.scan.photo, undefined, 'la foto no vuelve al navegador');

    // Lo que recibe el OCR: la foto tal como llegó y su tipo. Nada sale de la máquina.
    const [call] = fake.calls;
    assert.equal(call.imageB64, PHOTO);
    assert.equal(call.mediaType, 'image/jpeg');

    const created = db.prepare("SELECT COUNT(*) AS n FROM ingredients WHERE source = 'label'").get();
    assert.equal(created.n, 0, 'leer la etiqueta no crea el alimento');
});

test('si el motor falla la foto queda pendiente, y el reintento la lee', async () => {
    ocr.setEngineForTests(fakeEngine([new Error('el OCR tardó demasiado'), DEL_VALLE]));
    const first = await api().post('/api/label-scans').send({ photo: PHOTO, mediaType: 'image/png' });
    assert.equal(first.status, 201);
    assert.equal(first.body.data.scan.status, 'pending');
    assert.equal(first.body.data.draft, null);
    assert.match(first.body.data.scan.error, /tardó demasiado/);

    const id = first.body.data.scan.id;
    const retry = await api().post(`/api/label-scans/${id}/retry`);
    assert.equal(retry.body.data.scan.status, 'extracted');
    assert.equal(retry.body.data.draft.nutrients.kcalPer100g, 44);

    const again = await api().post(`/api/label-scans/${id}/retry`);
    assert.equal(again.status, 400, 'una foto ya leída no se vuelve a leer');
});

test('si el motor de lectura no carga, la foto queda pendiente con el motivo', async () => {
    ocr.setEngineForTests(fakeEngine([new Error('no se pudo cargar el motor')]));
    const res = await api().post('/api/label-scans').send({ photo: PHOTO, mediaType: 'image/webp' });
    assert.equal(res.body.data.scan.status, 'pending');
    assert.match(res.body.data.scan.error, /motor/);
});

test('the pending queue lists the photos without their image', async () => {
    ocr.setEngineForTests(fakeEngine([new Error('sin red')]));
    const scan = (await api().post('/api/label-scans').send({ photo: PHOTO, mediaType: 'image/jpeg' })).body.data.scan;
    const list = await api().get('/api/label-scans');
    // The database is shared by the file: look for this test's photo, not the count
    const mine = list.body.data.pending.find(s => s.id === scan.id);
    assert.ok(mine, 'la foto pendiente aparece en la cola');
    assert.equal(mine.photo, undefined);
    assert.equal(mine.status, 'pending');
});

test('applying a scan links the food created from it and drops the photo, the row stays', async () => {
    ocr.setEngineForTests(fakeEngine([DEL_VALLE]));
    const scan = (await api().post('/api/label-scans').send({ photo: PHOTO, mediaType: 'image/jpeg' })).body.data.scan;

    const food = await api().post('/api/ingredients').send({
        name: 'Néctar de manzana', brand: 'del Valle', servingAmount: 200, servingUnit: 'mL',
        densityGPerMl: 1, source: 'label', kcalPer100g: 44
    });
    assert.equal(food.status, 201);
    assert.equal(food.body.data.source, 'label');

    const applied = await api().post(`/api/label-scans/${scan.id}/apply`).send({ ingredientId: food.body.data.id });
    assert.equal(applied.body.data.status, 'applied');
    assert.equal(applied.body.data.ingredientId, food.body.data.id);
    const row = db.prepare('SELECT photo_b64 FROM label_scans WHERE id = ?').get(scan.id);
    assert.equal(row.photo_b64, null, 'la foto se borra al aplicar');
});

test('the density is chosen by the nutricionista and recomputes the draft without a new call', async () => {
    const oil = {
        product: { name: 'Aceite', brand: null, ingredientsText: null },
        serving: { amount: '15', unit: 'mL' },
        rows: [{ key: 'energy_kcal', label: 'Energía', perServing: '120', unit: 'kcal', dailyValuePct: null, per100: null }]
    };
    const fake = fakeEngine([oil]);
    ocr.setEngineForTests(fake);
    const scan = (await api().post('/api/label-scans').send({ photo: PHOTO, mediaType: 'image/jpeg' })).body.data.scan;
    const res = await api().post(`/api/label-scans/${scan.id}/draft`).send({ densityGPerMl: 0.92 });
    assert.equal(res.body.data.draft.nutrients.kcalPer100g, 869.565);
    assert.equal(fake.calls.length, 1, 'recalcular no vuelve a llamar al modelo');
});


test('reception cannot read labels; another consultorio cannot see the photo', async () => {
    const reception = sessionFor('recepcion');
    assert.equal((await api(reception).post('/api/label-scans').send({ photo: PHOTO, mediaType: 'image/jpeg' })).status, 403);

    ocr.setEngineForTests(fakeEngine([new Error('sin red')]));
    const scan = (await api().post('/api/label-scans').send({ photo: PHOTO, mediaType: 'image/jpeg' })).body.data.scan;
    const other = sessionFor('admin');
    assert.equal((await api(other).post(`/api/label-scans/${scan.id}/retry`)).status, 404);
    assert.equal((await api(other).get('/api/label-scans')).body.data.pending.length, 0);
});

test('the photo is validated: unknown media type and missing photo are rejected', async () => {
    assert.equal((await api().post('/api/label-scans').send({ photo: PHOTO, mediaType: 'image/gif' })).status, 400);
    assert.equal((await api().post('/api/label-scans').send({ mediaType: 'image/jpeg' })).status, 400);
});
