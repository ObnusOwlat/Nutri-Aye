// Pure functions: no database, no network
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeExtraction, parseNumber, toFieldUnit } = require('../src/lib/label-normalize');
const { validateLabel } = require('../src/lib/label-validate');

// Néctar del Valle Manzana 200 mL: the label as printed. kJ says 386 but 88 kcal × 4,184 = 368.
const DEL_VALLE = {
    product: { name: 'Néctar de manzana', brand: 'del Valle', ingredientsText: 'agua, azúcar, jugo concentrado de manzana' },
    serving: { amount: '200', unit: 'mL' },
    rows: [
        { key: 'energy_kcal', perServing: '88', unit: 'kcal' },
        { key: 'energy_kj', perServing: '386', unit: 'kJ' },
        { key: 'carbs', perServing: '22', unit: 'g' },
        { key: 'sugars', perServing: '22', unit: 'g' },
        { key: 'fat', perServing: '0', unit: 'g' },
        { key: 'sodium', perServing: '22', unit: 'mg' },
        { key: 'vitamin_a', perServing: '200', unit: 'mcg', dailyValuePct: '33' },
        { key: 'vitamin_c', perServing: '45', unit: 'mg', dailyValuePct: '100' },
        { key: 'vitamin_d', perServing: '1,1', unit: 'mcg', dailyValuePct: '22' }
    ]
};

const blocking = (warnings) => warnings.filter(w => w.level === 'bloqueo');

test('regression: del Valle — the kJ/kcal mismatch is flagged and blocks, never corrected', () => {
    const { draft, warnings } = normalizeExtraction(DEL_VALLE);
    const energy = blocking(warnings).filter(w => w.field === 'kcal');
    assert.equal(energy.length, 1, 'la fila de energía tiene que marcarse');
    assert.match(energy[0].message, /386 kJ/);
    // The value printed in kcal is kept as read: nothing is guessed
    assert.equal(draft.perServing.kcal, 88);
});

test('regression: del Valle — per 100 g with the density assumed at 1,0 and the portion kept', () => {
    const { draft, warnings } = normalizeExtraction(DEL_VALLE);
    assert.equal(draft.nutrients.kcalPer100g, 44);
    assert.equal(draft.nutrients.carbsPer100g, 11);
    assert.equal(draft.nutrients.sugarPer100g, 11);
    assert.equal(draft.nutrients.sodiumPer100g, 11);
    assert.equal(draft.nutrients.fatPer100g, 0);
    assert.equal(draft.nutrients.vitaminAPer100g, 100);
    assert.equal(draft.nutrients.vitaminCPer100g, 22.5);
    assert.equal(draft.nutrients.vitaminDPer100g, 0.55);
    assert.equal(draft.servingAmount, 200);
    assert.equal(draft.servingUnit, 'mL');
    assert.equal(draft.densityGPerMl, 1);
    assert.equal(draft.unit, 'gram', 'la unidad del alimento sigue siendo gramo: los valores son por 100 g');
    assert.ok(warnings.some(w => w.level === 'aviso' && /Densidad asumida/.test(w.message)));
});

test('the rest of the del Valle label is consistent: only the energy row is blocking', () => {
    const { warnings } = normalizeExtraction(DEL_VALLE);
    assert.deepEqual(blocking(warnings).map(w => w.field), ['kcal']);
});

test('oil with its real density: 15 mL at 0,92 g/mL is 13,8 g, not 15 g', () => {
    const oil = {
        product: { name: 'Aceite de girasol' },
        serving: { amount: '15', unit: 'mL' },
        rows: [
            { key: 'energy_kcal', perServing: '120', unit: 'kcal' },
            { key: 'fat', perServing: '13,6', unit: 'g' },
            { key: 'carbs', perServing: '0', unit: 'g' }
        ]
    };
    const { draft, warnings } = normalizeExtraction(oil, { densityGPerMl: 0.92 });
    assert.equal(draft.servingAmount, 15);
    assert.equal(draft.densityGPerMl, 0.92);
    assert.equal(draft.nutrients.kcalPer100g, 869.565, '120 kcal en 13,8 g, no en 15 g');
    assert.ok(!warnings.some(w => /Densidad asumida/.test(w.message)), 'con densidad cargada no hay aviso de asumida');
    assert.deepEqual(blocking(warnings), [], 'kcal 120 cuadra con 13,6 g de grasa');
});

test('a trace ("<1") is a state, not a measured number, and raises no warning', () => {
    const { draft, warnings } = normalizeExtraction({
        serving: { amount: '200', unit: 'mL' },
        rows: [{ key: 'saturated_fat', perServing: '<1', unit: 'g' }]
    });
    assert.deepEqual(draft.traces, ['saturatedFat']);
    assert.equal(draft.nutrients.saturatedFatPer100g, undefined);
    assert.deepEqual(blocking(warnings), []);
});

test('ambiguous "1.100" is resolved by the printed %VD, and left blank without it', () => {
    const withDv = normalizeExtraction({
        serving: { amount: '100', unit: 'g' },
        rows: [{ key: 'vitamin_d', perServing: '1.100', unit: 'mcg', dailyValuePct: '22' }]
    });
    assert.equal(withDv.draft.perServing.vitaminD, 1.1);
    assert.deepEqual(blocking(withDv.warnings), []);

    const withoutDv = normalizeExtraction({
        serving: { amount: '100', unit: 'g' },
        rows: [{ key: 'vitamin_d', perServing: '1.100', unit: 'mcg' }]
    });
    assert.equal(withoutDv.draft.perServing.vitaminD, null);
    assert.equal(blocking(withoutDv.warnings)[0].field, 'vitaminD');
});

test('an unreadable portion converts nothing and blocks', () => {
    const { draft, warnings } = normalizeExtraction({
        serving: { amount: null, unit: null },
        rows: [{ key: 'carbs', perServing: '22', unit: 'g' }]
    });
    assert.deepEqual(draft.nutrients, {});
    assert.ok(blocking(warnings).some(w => w.field === 'servingAmount'));
});

test('energy printed only in kJ gives kcal, flagged as calculated', () => {
    const { draft, warnings } = normalizeExtraction({
        serving: { amount: '100', unit: 'g' },
        rows: [{ key: 'energy_kj', perServing: '368', unit: 'kJ' }]
    });
    // 368 kJ / 4,184 = 87,954 kcal (not 88: 88 kcal are 368,2 kJ)
    assert.equal(draft.perServing.kcal, 368 / 4.184);
    assert.equal(draft.nutrients.kcalPer100g, 87.954);
    assert.ok(warnings.some(w => w.level === 'aviso' && /calculada desde kJ/.test(w.message)));
});

test('the number parser handles Paraguayan format, traces and invalid text', () => {
    assert.deepEqual(parseNumber('1,1'), { status: 'ok', value: 1.1 });
    assert.deepEqual(parseNumber('1.5'), { status: 'ok', value: 1.5 });
    assert.deepEqual(parseNumber('1.250,5'), { status: 'ok', value: 1250.5 });
    assert.deepEqual(parseNumber(' 88 '), { status: 'ok', value: 88 });
    assert.equal(parseNumber('<1').status, 'trace');
    assert.equal(parseNumber('traza').status, 'trace');
    assert.equal(parseNumber('').status, 'missing');
    assert.equal(parseNumber('abc').status, 'invalid');
    assert.deepEqual(parseNumber('1.100').candidates, [1100, 1.1]);
});

test('units: mcg written as meg/ug are the same unit; mg to mcg converts', () => {
    assert.equal(toFieldUnit(200, 'meg', 'vitaminA'), 200);
    assert.equal(toFieldUnit(200, 'ug', 'vitaminA'), 200);
    assert.equal(toFieldUnit(0.2, 'mg', 'vitaminA'), 200);
    assert.equal(toFieldUnit(5, 'kcal', 'protein'), null, 'energía no es masa');
});

test('validation: sugars above carbohydrates and macros above the portion are blocking', () => {
    const warnings = validateLabel({ perServing: { sugar: 30, carbs: 20, fat: 0 }, servingGrams: 200 });
    assert.ok(warnings.some(w => w.field === 'sugar' && w.level === 'bloqueo'));
    const heavy = validateLabel({ perServing: { carbs: 150, protein: 60, fat: 20 }, servingGrams: 100 });
    assert.ok(heavy.some(w => w.field === 'carbs' && /suman/.test(w.message)));
});
