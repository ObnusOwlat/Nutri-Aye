// Evaluación reproducible: fecha civil y entradas explícitas. Sin base, red, reloj ni selección automática de ecuación.
const { evaluationInput } = require('../validation/evaluation');
const { EQUATIONS } = require('./evaluation-equations');
const { anthropometry } = require('./evaluation-anthropometry');
const { ageOn } = require('../../../frontend/public/js/civil-date');

function applyGoal(total, goal) {
    if (goal.kind === 'maintain') return total;
    const delta = goal.mode === 'percent' ? total * goal.value / 100 : goal.value;
    return total + (goal.kind === 'lose' ? -delta : delta);
}

function energyResult(id, def, p) {
    const used = Object.fromEntries(def.requires.map(k => [k, p[k] ?? null]));
    if (def.requires.includes('fatFreeMassKg')) used.bodyFat = p.bodyFat ?? null;
    if (def.basis === 'resting') used.activityFactor = p.activityFactor;
    used.goal = p.goal;
    const missing = def.requires.filter(k => p[k] == null || (k === 'sex' && !['male', 'female'].includes(p[k])));
    const result = {
        id, name: def.name, version: def.version, source: structuredClone(def.source), formula: def.formula,
        inputsUsed: used, basis: def.basis, activityApplied: def.basis === 'resting',
        status: missing.length ? 'missing_data' : 'ok', missing,
        restingKcal: null, totalKcal: null, targetKcal: null, warnings: [...def.warnings]
    };
    if (missing.length) return result;
    const value = def.calculate(p);
    const total = def.basis === 'resting' ? value * p.activityFactor : value;
    const target = applyGoal(total, p.goal);
    if (def.basis === 'resting' && value > 0) result.restingKcal = value;
    if (total > 0 && Number.isFinite(total)) result.totalKcal = total;
    if (target > 0 && Number.isFinite(target)) result.targetKcal = target;
    if (value <= 0 || !Number.isFinite(value) || result.totalKcal == null || result.targetKcal == null) {
        result.status = 'invalid_result';
        if (result.totalKcal != null && result.targetKcal == null && p.goal.kind === 'lose') {
            // El objetivo se RESTA del total: si la usuaria cargó su meta (ej. 1900) en vez de la cantidad a bajar, queda en cero o negativo
            result.goalConflict = true;
            const unit = p.goal.mode === 'percent' ? '%' : ' kcal';
            result.warnings.push(`El objetivo «bajar ${p.goal.value}${unit}» es una cantidad que se resta del total, y deja este resultado en cero o negativo. Si ${p.goal.value} es la meta de kcal y no lo que se baja, cargá la cantidad a bajar (total menos meta) o elegí «Mantener».`);
        } else {
            result.warnings.push('Resultado no positivo o no finito: revisá entradas y objetivo; no se aplica un piso automático.');
        }
    }
    if (result.status === 'ok' && p.goal.kind === 'lose' && result.targetKcal < result.totalKcal * 0.5) {
        // Aviso, no bloqueo: no hay piso automático. Típico error: cargar la meta en vez de la cantidad a bajar
        result.lowTarget = true;
        result.warnings.push(`Meta muy baja: bajar ${p.goal.value}${p.goal.mode === 'percent' ? '%' : ' kcal'} deja ${Math.round(result.targetKcal)} kcal, menos de la mitad del total. Revisá la cantidad del objetivo: es lo que se resta, no la meta.`);
    }
    return result;
}

function evaluateNutrition(raw) {
    const input = evaluationInput.parse(raw);
    const ageYears = input.dateOfBirth ? ageOn(input.dateOfBirth, input.evaluationDate) : input.ageYears ?? null;
    const measures = anthropometry(input);
    const p = { ...input, ageYears, fatFreeMassKg: measures.fatFreeMass.value };
    const energy = Object.fromEntries(Object.entries(EQUATIONS).map(([id, def]) => [id, energyResult(id, def, p)]));
    return {
        version: '1.0.0', evaluationDate: input.evaluationDate, input, ageYears,
        ageSource: input.dateOfBirth ? 'date_of_birth' : input.ageYears != null ? 'entered' : 'missing',
        anthropometry: measures, energy, selectedEquation: input.selectedEquation ?? null,
        selected: input.selectedEquation ? energy[input.selectedEquation] : null
    };
}

module.exports = { evaluateNutrition };
