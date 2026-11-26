// Real label from Ariel's test photos: Yoghurt La Holanda sabor vainilla, pote 180 g.
// The table is transcribed as the vision model would return it (as printed, Paraguayan format).
// Pure functions: no database, no network.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeExtraction } = require('../src/lib/label-normalize');

const LA_HOLANDA = {
    product: {
        name: 'Yoghurt sabor vainilla',
        brand: 'La Holanda',
        ingredientsText: 'Leche parcialmente descremada, azúcar, fermento láctico (S. termophilus, L. bulgaricus), gelatina, estabilizante carragenina, enzima lactasa, saborizante/aromatizante'
    },
    // "Porción: 180 g (un pote)". The footnote's "porción de referencia 200 g" is NOT the declared portion.
    serving: { amount: '180', unit: 'g' },
    rows: [
        { key: 'energy_kcal', label: 'Valor Energético', perServing: '135', unit: 'kcal', dailyValuePct: '7', per100: null },
        { key: 'energy_kj', label: 'Valor Energético', perServing: '571', unit: 'kJ', dailyValuePct: null, per100: null },
        { key: 'carbs', label: 'Carbohidratos, de los cuales', perServing: '23', unit: 'g', dailyValuePct: '8', per100: null },
        // The sub-rows (lactosa 0, glucosa 2,3, galactosa 2,3, sacarosa 18) are not printed as "azúcares totales": no sugar row
        { key: 'protein', label: 'Proteínas', perServing: '4,7', unit: 'g', dailyValuePct: '6', per100: null },
        { key: 'fat', label: 'Grasas totales', perServing: '2,7', unit: 'g', dailyValuePct: '5', per100: null },
        { key: 'saturated_fat', label: 'Grasas saturadas', perServing: '1,6', unit: 'g', dailyValuePct: '7', per100: null },
        { key: 'trans_fat', label: 'Grasas trans', perServing: '0', unit: 'g', dailyValuePct: null, per100: null },
        { key: 'fiber', label: 'Fibra alimentaria', perServing: '0', unit: 'g', dailyValuePct: '0', per100: null },
        { key: 'sodium', label: 'Sodio', perServing: '107', unit: 'mg', dailyValuePct: '5', per100: null },
        { key: 'calcium', label: 'Calcio', perServing: '130', unit: 'mg', dailyValuePct: '13', per100: null }
    ]
};

const blocking = (warnings) => warnings.filter(w => w.level === 'bloqueo');
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.001, `${actual} != ${expected}`);

test('La Holanda vainilla 180 g: the printed portion is used, not the 200 g reference', () => {
    const { draft } = normalizeExtraction(LA_HOLANDA);
    assert.equal(draft.servingAmount, 180);
    assert.equal(draft.servingUnit, 'g');
    assert.equal(draft.densityGPerMl, null, 'es sólido: no hay densidad');
    assert.equal(draft.brand, 'La Holanda');
});

test('La Holanda: the table is consistent (kcal vs kJ, macros) and nothing blocks', () => {
    const { warnings } = normalizeExtraction(LA_HOLANDA);
    assert.deepEqual(blocking(warnings), [], '135 kcal = 571 kJ (dentro de tolerancia) y 4·23 + 4·4,7 + 9·2,7 = 135 kcal');
});

test('La Holanda per 100 g: 135 kcal in 180 g is 75 kcal/100 g', () => {
    const { draft } = normalizeExtraction(LA_HOLANDA);
    const n = draft.nutrients;
    close(n.kcalPer100g, 75);
    close(n.carbsPer100g, 12.778);
    close(n.proteinPer100g, 2.611);
    close(n.fatPer100g, 1.5);
    close(n.saturatedFatPer100g, 0.889);
    close(n.fiberPer100g, 0);
    close(n.sodiumPer100g, 59.444);  // 107 mg in 180 g
    close(n.calciumPer100g, 72.222); // 130 mg in 180 g
});

test('La Holanda: the total sugar is not invented from the sub-rows', () => {
    const { draft } = normalizeExtraction(LA_HOLANDA);
    assert.equal(draft.nutrients.sugarPer100g, undefined);
});

test('La Holanda: a misread kcal (153 for 135) is flagged, not corrected', () => {
    const misread = { ...LA_HOLANDA, rows: LA_HOLANDA.rows.map(r => (r.key === 'energy_kcal' ? { ...r, perServing: '153' } : r)) };
    const { draft, warnings } = normalizeExtraction(misread);
    assert.equal(draft.perServing.kcal, 153, 'se guarda lo leído, no se corrige');
    assert.ok(blocking(warnings).some(w => w.field === 'kcal' && /no cuadra con los macros/.test(w.message)));
});
