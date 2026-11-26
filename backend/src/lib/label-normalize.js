// From what the vision model read (strings, as printed) to the draft of the
// ingredient form: numbers in Spanish/Paraguayan format, units, traces, and the
// conversion of the declared portion to values per 100 g (the base of the app).
const { validateLabel, DAILY_VALUE } = require('./label-validate');

// Row key of the extraction -> field of the ingredient (camelCase, no "Per100g")
const ROW_FIELDS = {
    energy_kcal: 'kcal', protein: 'protein', carbs: 'carbs', sugars: 'sugar', fat: 'fat',
    saturated_fat: 'saturatedFat', fiber: 'fiber', sodium: 'sodium', cholesterol: 'cholesterol',
    vitamin_a: 'vitaminA', vitamin_b1: 'vitaminB1', vitamin_b2: 'vitaminB2', vitamin_b3: 'vitaminB3',
    vitamin_b5: 'vitaminB5', vitamin_b6: 'vitaminB6', vitamin_b9: 'vitaminB9', vitamin_b12: 'vitaminB12',
    vitamin_c: 'vitaminC', vitamin_d: 'vitaminD', vitamin_e: 'vitaminE', vitamin_k: 'vitaminK',
    calcium: 'calcium', iron: 'iron', magnesium: 'magnesium', phosphorus: 'phosphorus',
    potassium: 'potassium', selenium: 'selenium', zinc: 'zinc', manganese: 'manganese', copper: 'copper'
};

// Unit each field is stored in (the same as the USDA columns of the catalog)
const FIELD_UNIT = {
    kcal: 'kcal', protein: 'g', carbs: 'g', sugar: 'g', fat: 'g', saturatedFat: 'g', fiber: 'g',
    sodium: 'mg', cholesterol: 'mg', vitaminC: 'mg', vitaminE: 'mg', vitaminB1: 'mg', vitaminB2: 'mg',
    vitaminB3: 'mg', vitaminB5: 'mg', vitaminB6: 'mg', calcium: 'mg', iron: 'mg', magnesium: 'mg',
    phosphorus: 'mg', potassium: 'mg', zinc: 'mg', manganese: 'mg', copper: 'mg',
    vitaminA: 'mcg', vitaminD: 'mcg', vitaminK: 'mcg', vitaminB9: 'mcg', vitaminB12: 'mcg', selenium: 'mcg'
};

const UNIT_ALIASES = {
    g: 'g', mg: 'mg', mcg: 'mcg', ug: 'mcg', 'µg': 'mcg', 'μg': 'mcg', meg: 'mcg', mcq: 'mcg',
    kcal: 'kcal', kj: 'kJ'
};
const MASS_IN_GRAMS = { g: 1, mg: 1e-3, mcg: 1e-6 };

const normUnit = (unit) => UNIT_ALIASES[String(unit ?? '').trim().toLowerCase().replace(/\./g, '')] ?? null;

// '88' -> 88 · '1,1' -> 1.1 · '1.5' -> 1.5 · '<1' / 'tr' / 'traza' -> trace (not a measured value)
// '1.100' -> ambiguous (1100 or 1,1): the caller decides with the %VD printed next to it
function parseNumber(raw) {
    if (raw == null) return { status: 'missing' };
    const text = String(raw).trim().toLowerCase();
    if (!text) return { status: 'missing' };
    if (/^(<|tr\b|traza|no sig)/.test(text)) return { status: 'trace' };
    // OCR-style confusions inside a number
    const cleaned = text.replace(/\s/g, '').replace(/o/g, '0').replace(/[il]/g, '1');
    if (!/^\d[\d.,]*$/.test(cleaned)) return { status: 'invalid' };
    const dots = (cleaned.match(/\./g) || []).length;
    const commas = (cleaned.match(/,/g) || []).length;
    if (commas === 0 && dots === 0) return { status: 'ok', value: Number(cleaned) };
    if (commas === 0 && dots === 1 && !/\.\d{3}$/.test(cleaned)) return { status: 'ok', value: Number(cleaned) };
    if (commas === 1 && dots === 0) return { status: 'ok', value: Number(cleaned.replace(',', '.')) };
    if (commas === 1 && /^\d{1,3}(\.\d{3})+,\d+$/.test(cleaned)) {
        return { status: 'ok', value: Number(cleaned.replace(/\./g, '').replace(',', '.')) };
    }
    if (commas === 0 && /^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
        return { status: 'ambiguous', candidates: [Number(cleaned.replace(/\./g, '')), Number(cleaned)] };
    }
    return { status: 'invalid' };
}

// Ambiguous "1.100": keep the candidate whose printed %VD matches; otherwise nothing
function resolveAmbiguous(parsed, field, dvPct) {
    const reference = DAILY_VALUE[field];
    if (dvPct == null || !reference) return null;
    const fits = parsed.candidates.filter(c => Math.abs((c / reference) * 100 - dvPct) <= 1);
    return fits.length === 1 ? fits[0] : null;
}

// Converts an amount printed in one mass unit to the unit of the field
function toFieldUnit(value, printedUnit, field) {
    const from = normUnit(printedUnit);
    const to = FIELD_UNIT[field];
    if (!from || from === to) return value;
    if (MASS_IN_GRAMS[from] && MASS_IN_GRAMS[to]) return Number((value * MASS_IN_GRAMS[from] / MASS_IN_GRAMS[to]).toPrecision(12));
    return null;
}

// Declared portion. Without a certain amount and unit nothing is converted.
function readServing(raw = {}, densityOverride = null) {
    const warnings = [];
    const parsed = parseNumber(raw.amount);
    const amount = parsed.status === 'ok' ? parsed.value : null;
    const unit = ['g', 'mL'].includes(raw.unit) ? raw.unit : null;
    if (amount == null || unit == null) {
        warnings.push({ field: 'servingAmount', level: 'bloqueo', message: 'No se leyó la porción con certeza. Los nutrientes quedan sin convertir.' });
        return { amount: null, unit: null, density: null, grams: null, warnings };
    }
    let density = null;
    if (unit === 'mL') {
        density = densityOverride ?? 1.0;
        if (densityOverride == null) {
            warnings.push({ field: 'densityGPerMl', level: 'aviso', message: 'Densidad asumida 1,0 (no está en la etiqueta). Revisar si es un líquido espeso o aceite.' });
        }
    }
    const grams = unit === 'g' ? amount : amount * density;
    return { amount, unit, density, grams, warnings };
}

function readRows(rows = []) {
    const perServing = {}, dailyValuePct = {}, per100Printed = {}, traces = [], warnings = [];
    let energyKj = null;
    for (const row of rows) {
        if (row.key === 'energy_kj') {
            const kj = parseNumber(row.perServing);
            if (kj.status === 'ok') energyKj = kj.value;
            continue;
        }
        const field = ROW_FIELDS[row.key];
        if (!field) continue;

        const dv = parseNumber(row.dailyValuePct);
        const dvPct = dv.status === 'ok' ? dv.value : null;
        if (dvPct != null) dailyValuePct[field] = dvPct;

        const parsed = parseNumber(row.perServing);
        if (parsed.status === 'trace') {
            traces.push(field);
            perServing[field] = null;
        } else if (parsed.status === 'ok') {
            perServing[field] = toFieldUnit(parsed.value, row.unit, field);
        } else if (parsed.status === 'ambiguous') {
            const value = resolveAmbiguous(parsed, field, dvPct);
            perServing[field] = value;
            if (value == null) warnings.push({ field, level: 'bloqueo', message: `Valor ambiguo (${row.perServing}): puede ser 1,1 o 1.100. Revisar.` });
        } else if (parsed.status === 'invalid') {
            perServing[field] = null;
            warnings.push({ field, level: 'bloqueo', message: `No se pudo leer el valor "${row.perServing}".` });
        }
        if (perServing[field] === null && parsed.status === 'ok') {
            warnings.push({ field, level: 'bloqueo', message: `Unidad "${row.unit}" no compatible con ${FIELD_UNIT[field]}.` });
        }

        const per100 = parseNumber(row.per100);
        if (per100.status === 'ok') per100Printed[field] = toFieldUnit(per100.value, row.unit, field);
    }
    return { perServing, dailyValuePct, per100Printed, traces, energyKj, warnings };
}

const round = (n) => Math.round(n * 1000) / 1000;

// extraction: what the OCR read (see label-ocr.js). densityGPerMl: what the
// nutricionista chose for a liquid; null = assumed 1,0 with a warning.
function normalizeExtraction(extraction, { densityGPerMl = null } = {}) {
    const serving = readServing(extraction.serving, densityGPerMl);
    const rows = readRows(extraction.rows);
    const warnings = [...serving.warnings, ...rows.warnings];

    // Energy only in kJ: kcal = kJ / 4,184, flagged so it is not taken as printed
    const { perServing } = rows;
    if (perServing.kcal == null && rows.energyKj != null) {
        perServing.kcal = rows.energyKj / 4.184;
        warnings.push({ field: 'kcal', level: 'aviso', message: 'Energía calculada desde kJ (la etiqueta no trae kcal).' });
    }

    warnings.push(...validateLabel({
        perServing, dailyValuePct: rows.dailyValuePct, servingGrams: serving.grams, energyKj: rows.energyKj
    }));

    const nutrients = {};
    if (serving.grams == null) {
        warnings.push({ field: 'servingAmount', level: 'bloqueo', message: 'Sin porción confiable no hay conversión a 100 g.' });
    } else {
        for (const [field, value] of Object.entries(perServing)) {
            if (value == null) continue;
            const converted = round((value * 100) / serving.grams);
            const printed = rows.per100Printed[field];
            if (printed != null) {
                if (Math.abs(printed - converted) > Math.max(0.1 * converted, 0.5)) {
                    warnings.push({ field, level: 'revisar', message: `La columna "por 100" (${printed}) no coincide con la de la porción (${converted}).` });
                }
                nutrients[`${field}Per100g`] = round(printed);
            } else {
                nutrients[`${field}Per100g`] = converted;
            }
        }
    }

    const draft = {
        name: extraction.product?.name ?? null,
        brand: extraction.product?.brand ?? null,
        ingredientsText: extraction.product?.ingredientsText ?? null,
        servingAmount: serving.amount,
        servingUnit: serving.unit,
        densityGPerMl: serving.unit === 'mL' ? serving.density : null,
        unit: 'gram',
        source: 'label',
        nutrients,
        traces: rows.traces,
        perServing,
        servingGrams: serving.grams
    };
    return { draft, warnings };
}

module.exports = { normalizeExtraction, parseNumber, toFieldUnit, normUnit, ROW_FIELDS, FIELD_UNIT };
