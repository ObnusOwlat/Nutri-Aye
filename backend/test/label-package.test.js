const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, db, createIngredient } = require('./helpers');

test('an ingredient keeps its package data: brand, declared portion, ingredient list, density', async () => {
    const created = await createIngredient({
        name: 'Néctar de manzana', brand: 'del Valle', servingAmount: 200, servingUnit: 'mL',
        ingredientsText: 'agua, azúcar, jugo concentrado de manzana', densityGPerMl: 1.05, source: 'label'
    });
    assert.equal(created.brand, 'del Valle');
    assert.equal(created.servingAmount, 200);
    assert.equal(created.servingUnit, 'mL');
    assert.equal(created.ingredientsText, 'agua, azúcar, jugo concentrado de manzana');
    assert.equal(created.densityGPerMl, 1.05);
    assert.equal(created.source, 'label');
    // The nutrients still go in per 100 g and the unit is still gram
    assert.equal(created.unit, 'gram');

    const updated = await api().put(`/api/ingredients/${created.id}`).send({ brand: 'Otra marca' });
    assert.equal(updated.body.data.brand, 'Otra marca');
    assert.equal(updated.body.data.servingAmount, 200, 'fields not sent are kept');
});

test('package data is validated: unknown serving unit and negative density are rejected', async () => {
    assert.equal((await api().post('/api/ingredients').send({ name: 'X', servingUnit: 'cup' })).status, 400);
    assert.equal((await api().post('/api/ingredients').send({ name: 'X', densityGPerMl: -1 })).status, 400);
    assert.equal((await api().post('/api/ingredients').send({ name: 'X', source: 'usda_foundation' })).status, 400);
});

test('migration 20 is recorded and the label_scans table exists', () => {
    const version = db.prepare('SELECT version FROM schema_version WHERE version = 20').get();
    assert.ok(version);
    const cols = db.prepare('PRAGMA table_info(label_scans)').all().map(c => c.name);
    for (const col of ['org_id', 'status', 'photo_b64', 'extracted_json', 'warnings_json', 'ingredient_id']) {
        assert.ok(cols.includes(col), `falta la columna ${col}`);
    }
});
