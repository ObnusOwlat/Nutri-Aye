// Relaciones aritméticas, sin diagnósticos ni clasificación automática de riesgos.
const WHO = {
    citation: 'OMS: IMC = P(kg)/h(m)²',
    url: 'https://www.who.int/news-room/fact-sheets/detail/obesity-and-overweight'
};
const convention = {
    citation: 'Convención profesional explícita, no peso ideal universal',
    url: 'urn:nutri-aye:reference-weight:1'
};
const arithmetic = {
    citation: 'Definición aritmética; método y fecha de medición acompañan la entrada',
    url: 'urn:nutri-aye:anthropometry:1'
};

function measure(name, unit, inputsUsed, required, formula, source, calculate) {
    const missing = required.filter(k => inputsUsed[k] == null);
    return {
        name, version: '1.0.0', source: { ...source }, formula, unit, inputsUsed,
        status: missing.length ? 'missing_data' : 'ok', missing,
        value: missing.length ? null : calculate()
    };
}

function anthropometry(p) {
    const weightKg = p.weightKg ?? null, heightCm = p.heightCm ?? null;
    const waistCm = p.waistCm ?? null, hipCm = p.hipCm ?? null, bodyFat = p.bodyFat ?? null;
    const referenceBmi = p.reference.bmi;
    const bmi = measure('IMC', 'kg/m²', { weightKg, heightCm }, ['weightKg', 'heightCm'],
        'P/(H/100)²', WHO, () => weightKg / (heightCm / 100) ** 2);
    const waistHipRatio = measure('Cintura/cadera', 'ratio', { waistCm, hipCm }, ['waistCm', 'hipCm'],
        'cintura/cadera', arithmetic, () => waistCm / hipCm);
    const fatFreeMass = measure('MLG derivada', 'kg', { weightKg, bodyFat }, ['weightKg', 'bodyFat'],
        'P×(1-grasa%/100)', arithmetic, () => weightKg * (1 - bodyFat.percent / 100));
    fatFreeMass.derived = true;
    const referenceWeight = measure('Peso de referencia convencional', 'kg', { heightCm, referenceBmi }, ['heightCm'],
        'IMC elegido×(H/100)²', convention, () => referenceBmi * (heightCm / 100) ** 2);
    const adjustedWeight = measure('Peso ajustado 25%', 'kg',
        { weightKg, referenceWeightKg: referenceWeight.value, adjustment: 0.25 }, ['weightKg', 'referenceWeightKg'],
        'referencia+0.25×(actual-referencia)', convention, () => referenceWeight.value + 0.25 * (weightKg - referenceWeight.value));
    if (!p.reference.adjust25) Object.assign(adjustedWeight, { status: 'not_requested', missing: [], value: null });
    return { bmi, waistHipRatio, fatFreeMass, referenceWeight, adjustedWeight };
}

module.exports = { anthropometry };
