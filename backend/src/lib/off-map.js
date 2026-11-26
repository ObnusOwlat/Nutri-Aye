// OpenFoodFacts product -> draft of the food form. OFF already gives values per 100 g,
// so nothing is converted by portion. The data is community-made (anyone edits it):
// it goes through the same checks as a label reading, plus range checks, and it always
// needs a human review before saving.
const { FIELD_UNIT, toFieldUnit } = require('./label-normalize');
const { validateLabel } = require('./label-validate');

// OFF key (per 100 g) -> field. OFF gives mass nutrients in grams; toFieldUnit converts them
const OFF_FIELDS = {
    proteins_100g: 'protein', carbohydrates_100g: 'carbs', sugars_100g: 'sugar', fat_100g: 'fat',
    'saturated-fat_100g': 'saturatedFat', 'polyunsaturated-fat_100g': 'polyunsaturatedFat',
    'monounsaturated-fat_100g': 'monounsaturatedFat', fiber_100g: 'fiber', sodium_100g: 'sodium',
    cholesterol_100g: 'cholesterol', 'vitamin-a_100g': 'vitaminA', 'vitamin-b1_100g': 'vitaminB1',
    'vitamin-b2_100g': 'vitaminB2', 'vitamin-pp_100g': 'vitaminB3', 'pantothenic-acid_100g': 'vitaminB5',
    'vitamin-b6_100g': 'vitaminB6', 'vitamin-b9_100g': 'vitaminB9', 'vitamin-b12_100g': 'vitaminB12',
    'vitamin-c_100g': 'vitaminC', 'vitamin-d_100g': 'vitaminD', 'vitamin-e_100g': 'vitaminE',
    'vitamin-k_100g': 'vitaminK', calcium_100g: 'calcium', iron_100g: 'iron', magnesium_100g: 'magnesium',
    phosphorus_100g: 'phosphorus', potassium_100g: 'potassium', zinc_100g: 'zinc',
    selenium_100g: 'selenium', copper_100g: 'copper', manganese_100g: 'manganese'
};

// Names that look like a vitamin or mineral (for the unmapped-key warning)
const UNMAPPED = /^(vitamin|pantothen|niacin|folat|biotin|choline|iodine|chloride|calcium|iron|magnesium|phosphor|zinc|copper|manganese|selenium|potassium|fluor)/;

const MACROS = ['protein', 'carbs', 'fat'];
const round = (n) => Math.round(n * 1000) / 1000;
const number = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

// status: found (energy present) | incomplete (no energy per 100 g: the rest is shown, the energy is typed)
function offToFood(product, barcode) {
    const nutriments = product.nutriments || {};
    const per100 = {};
    const warnings = [];

    for (const [key, field] of Object.entries(OFF_FIELDS)) {
        const raw = number(nutriments[key]);
        if (raw == null) continue;
        const value = toFieldUnit(raw, 'g', field);
        if (value == null) continue;
        per100[field] = value;
        if (FIELD_UNIT[field] === 'g' && value > 100) {
            warnings.push({ field, level: 'bloqueo', message: `${value} g por 100 g: más que el alimento entero. Revisar.` });
        }
    }

    // Loud, not silent: a vitamin or mineral OFF sends under a name we do not map is reported by name
    for (const key of Object.keys(nutriments)) {
        if (!key.endsWith('_100g') || OFF_FIELDS[key] || !UNMAPPED.test(key) || number(nutriments[key]) == null) continue;
        warnings.push({ field: 'otros', level: 'aviso', message: `OpenFoodFacts trae «${key}» y la app todavía no lo carga: revisar si falta un campo.` });
    }

    const kcal = number(nutriments['energy-kcal_100g']);
    const kj = number(nutriments['energy-kj_100g']);
    if (kcal != null) per100.kcal = kcal;

    if (kcal != null && kcal > 900) {
        warnings.push({ field: 'kcal', level: 'bloqueo', message: `${kcal} kcal por 100 g: no es posible. Revisar.` });
    }
    if (kcal != null && MACROS.every(m => per100[m] == null)) {
        warnings.push({ field: 'kcal', level: 'revisar', message: 'Solo hay energía: OpenFoodFacts no trae macronutrientes. Revisar.' });
    }
    warnings.push(...validateLabel({ perServing: per100, servingGrams: 100, energyKj: kj }));

    if (kcal == null) {
        warnings.push({ field: 'kcal', level: 'aviso', message: 'OpenFoodFacts no trae energía por 100 g: completala a mano.' });
    }
    warnings.push({ field: 'name', level: 'revisar', message: 'Datos de OpenFoodFacts: los carga cualquier persona. Revisar antes de guardar.' });

    const draft = {
        name: product.product_name || null,
        brand: (product.brands || '').split(',')[0].trim() || null,
        ingredientsText: product.ingredients_text || null,
        servingAmount: null,
        servingUnit: null,
        densityGPerMl: null,
        unit: 'gram',
        source: 'openfoodfacts',
        barcode,
        nutrients: Object.fromEntries(Object.entries(per100).map(([field, value]) => [`${field}Per100g`, round(value)])),
        traces: [],
        perServing: per100
    };
    return { status: kcal == null ? 'incomplete' : 'found', draft, warnings };
}

module.exports = { offToFood, OFF_FIELDS };
