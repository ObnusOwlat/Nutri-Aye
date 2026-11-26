// Consistency rules for a label, on the values per SERVING as printed. They only
// mark: nothing is corrected here. 'bloqueo' = must be reviewed before saving;
// 'aviso' = informative. perServing uses the field keys of the ingredients table.
const KJ_PER_KCAL = 4.184;

// Mercosur daily values (%VD) used to check the printed percentages
const DAILY_VALUE = { vitaminA: 600, vitaminC: 45, vitaminD: 5 }; // mcg, mg, mcg

const warn = (field, level, message) => ({ field, level, message });

// Printed value vs the one it implies, with the tolerance the rule allows
const near = (actual, expected, tolerance) => Math.abs(actual - expected) <= tolerance;

function validateLabel({ perServing, dailyValuePct = {}, servingGrams = null, energyKj = null }) {
    const warnings = [];
    const v = perServing;

    // kJ = kcal x 4,184 (±3 % or ±2 kJ)
    if (energyKj != null && v.kcal != null) {
        const tolerance = Math.max(0.03 * energyKj, 2);
        if (!near(energyKj, v.kcal * KJ_PER_KCAL, tolerance)) {
            warnings.push(warn('kcal', 'bloqueo',
                `Energía: ${v.kcal} kcal × 4,184 = ${(v.kcal * KJ_PER_KCAL).toFixed(0)} kJ, pero la etiqueta dice ${energyKj} kJ. Revisar cuál de los dos números está mal leído.`));
        }
    }

    // kcal ≈ 4 × carbohidratos + 4 × proteínas + 9 × grasas (±10 % or ±5 kcal)
    if (v.kcal != null && v.carbs != null && v.fat != null) {
        const expected = 4 * v.carbs + 4 * (v.protein ?? 0) + 9 * v.fat;
        const tolerance = Math.max(0.10 * v.kcal, 5);
        if (!near(v.kcal, expected, tolerance)) {
            warnings.push(warn('kcal', 'bloqueo',
                `Energía ${v.kcal} kcal no cuadra con los macros (${expected.toFixed(1)} kcal calculadas).`));
        }
    }

    // Hard rules: sugars cannot exceed carbohydrates, and the macros cannot weigh more than the portion
    if (v.sugar != null && v.carbs != null && v.sugar > v.carbs) {
        warnings.push(warn('sugar', 'bloqueo', `Azúcares (${v.sugar} g) mayores que los carbohidratos (${v.carbs} g).`));
    }
    const macroGrams = (v.carbs ?? 0) + (v.protein ?? 0) + (v.fat ?? 0);
    if (servingGrams != null && macroGrams > servingGrams) {
        warnings.push(warn('carbs', 'bloqueo', `Los macros suman ${macroGrams} g en una porción de ${servingGrams.toFixed(0)} g.`));
    }

    // %VD printed vs the amount, within 1 point
    for (const [field, reference] of Object.entries(DAILY_VALUE)) {
        const printed = dailyValuePct[field];
        if (v[field] == null || printed == null) continue;
        const computed = (v[field] / reference) * 100;
        if (Math.abs(computed - printed) > 1) {
            warnings.push(warn(field, 'bloqueo',
                `%VD impreso ${printed} % no coincide con la cantidad (${v[field]} = ${computed.toFixed(0)} %).`));
        }
    }
    return warnings;
}

module.exports = { validateLabel, DAILY_VALUE, KJ_PER_KCAL };
