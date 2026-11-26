// Pestaña Evaluación: el formulario (precarga y entrada al servidor) y la tabla de resultados. Datos ficticios.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { evaluateNutrition } = require('../src/lib/evaluation');

const JS = path.join(__dirname, '..', '..', 'frontend', 'public', 'js');
function load(file, name) {
    const ctx = { UI: { escapeHtml: (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`) } };
    vm.runInNewContext(`${fs.readFileSync(path.join(JS, file), 'utf8').replace(/^const /, 'var ')}\nglobalThis.X = ${name};`, ctx);
    return ctx.X;
}
const Form = load('evaluation-form.js', 'EvaluationForm');
const Results = load('evaluation-results.js', 'EvaluationResults');
const plano = (x) => JSON.parse(JSON.stringify(x));

const patient = { dateOfBirth: '1986-03-10T00:00:00', gender: 'female' };
const metrics = [
    { date: '2026-11-05', source: 'portal', weight: 99, height: null, bodyFat: null, waist: null, hips: null, activityLevel: 'sedentary' },
    { date: '2026-11-01', source: 'consultorio', weight: 80, height: 168, bodyFat: 28.5, waist: 90, hips: 100, activityLevel: 'light' },
    { date: '2026-10-01', source: 'consultorio', weight: 82, height: 168, bodyFat: null, waist: null, hips: null, activityLevel: 'moderate' }
];
const complete = (over = {}) => ({
    ...Form.prefill(patient, metrics, '2026-11-06'), bodyFatMethod: 'bioimpedance', referenceBmi: '22', goalKind: 'maintain', ...over
});

test('precarga la última medición del consultorio y no la que anotó el paciente desde el portal', () => {
    const v = Form.prefill(patient, metrics, '2026-11-06');
    assert.equal(v.weightKg, 80);
    assert.equal(v.heightCm, 168);
    assert.equal(v.bodyFatPercent, 28.5);
    assert.equal(v.bodyFatMeasuredOn, '2026-11-01');
    assert.equal(v.waistCm, 90);
    assert.equal(v.hipCm, 100);
    assert.equal(v.activityKey, 'light');
    assert.equal(v.dateOfBirth, '1986-03-10');
    assert.equal(v.sex, 'female');
    assert.equal(v.evaluationDate, '2026-11-06');
});

test('precarga no inventa: sin mediciones los campos quedan vacíos y no elige objetivo ni referencia', () => {
    const v = Form.prefill({ gender: null }, [], '2026-11-06');
    assert.equal(v.weightKg, null);
    assert.equal(v.activityKey, '');
    assert.equal(v.referenceBmi, '');
    assert.equal(v.sex, 'other', 'sin sexo las ecuaciones por sexo quedan en falta dato');
    assert.equal(v.dateOfBirth, '');
});

test('toInput arma la entrada del servidor: números reales, coma decimal y nada de 0 por campo vacío', () => {
    const { input, missing, invalid } = Form.toInput(complete({ weightKg: '80,5', waistCm: '' }));
    assert.deepEqual(plano([missing, invalid]), [[], []]);
    assert.equal(input.weightKg, 80.5);
    assert.equal('waistCm' in input, false, 'un campo vacío se omite');
    assert.deepEqual(plano(input.bodyFat), { percent: 28.5, method: 'bioimpedance', measuredOn: '2026-11-01' });
    assert.equal(input.activityFactor, 1.375);
    assert.deepEqual(plano(input.goal), { kind: 'maintain' });
    assert.deepEqual(plano(input.reference), { bmi: 22, adjust25: false });
    assert.equal(input.dateOfBirth, '1986-03-10');
    assert.equal('ageYears' in input, false, 'nacimiento o edad, nunca ambos');
});

test('sin fecha de nacimiento se usa la edad escrita', () => {
    const { input } = Form.toInput(complete({ dateOfBirth: '', ageYears: '40' }));
    assert.equal(input.ageYears, 40);
    assert.equal('dateOfBirth' in input, false);
});

test('toInput avisa qué elecciones faltan: actividad, referencia, objetivo y datos de la grasa', () => {
    const { missing } = Form.toInput({ ...Form.prefill({}, [], '2026-11-06'), bodyFatPercent: '20', goalKind: 'lose', goalValue: '' });
    assert.deepEqual(plano(missing).sort(), ['IMC de referencia', 'actividad', 'fecha de la grasa', 'método de la grasa', 'valor del objetivo'].sort());
});

test('el método "otro" pide su detalle', () => {
    const { missing } = Form.toInput(complete({ bodyFatMethod: 'other', bodyFatDetail: '' }));
    assert.deepEqual(plano(missing), ['detalle del método de la grasa']);
    const ok = Form.toInput(complete({ bodyFatMethod: 'other', bodyFatDetail: 'Pliegues de 3 sitios' }));
    assert.equal(ok.input.bodyFat.methodDetail, 'Pliegues de 3 sitios');
});

test('un número ilegible se informa y no se manda', () => {
    const { input, invalid } = Form.toInput(complete({ weightKg: 'ochenta' }));
    assert.deepEqual(plano(invalid), ['Peso']);
    assert.equal('weightKg' in input, false);
});

test('bajar o subir lleva modo y valor positivo; mantener no lleva nada', () => {
    const lose = Form.toInput(complete({ goalKind: 'lose', goalMode: 'percent', goalValue: '15' }));
    assert.deepEqual(plano(lose.input.goal), { kind: 'lose', mode: 'percent', value: 15 });
});

test('la entrada que arma el formulario la acepta el motor del servidor', () => {
    const { input } = Form.toInput(complete({ goalKind: 'lose', goalMode: 'kcal', goalValue: '300', adjust25: true }));
    const result = evaluateNutrition(input);
    assert.equal(result.energy.mifflin_st_jeor.status, 'ok');
    assert.equal(result.ageSource, 'date_of_birth');
});

test('la tabla muestra todas las ecuaciones, redondea solo al mostrar y deja elegir las que están completas', () => {
    const { input } = Form.toInput(complete());
    const result = evaluateNutrition(input);
    const html = Results.html(result, 'mifflin_st_jeor');
    for (const id of Object.keys(result.energy)) assert.ok(html.includes(`value="${id}"`), id);
    assert.equal((html.match(/type="radio"/g) || []).length, Object.keys(result.energy).length);
    assert.match(html, /value="mifflin_st_jeor" +checked/);
    assert.doesNotMatch(html, /\d[.,]\d{5,}/, 'sin decimales largos a la vista');
});

test('"falta dato" con la causa en español y sin poder elegir esa ecuación', () => {
    const { input } = Form.toInput(complete({ bodyFatPercent: '', bodyFatMeasuredOn: '', bodyFatMethod: '' }));
    const html = Results.html(evaluateNutrition(input), null);
    assert.match(html, /Falta dato: % de grasa con método y fecha/);
    assert.match(html, /name="equation" value="cunningham_1980" disabled/);
    assert.doesNotMatch(html, /value="mifflin_st_jeor" disabled/);
});

test('kcal/kg muestra el reposo como "n/c": da el total directo, no es un dato faltante', () => {
    const { input } = Form.toInput(complete());
    const row = Results.html(evaluateNutrition(input), null).split('<tr').find(r => r.includes('value="kcal_kg_30"'));
    assert.match(row, /n\/c/);
    assert.doesNotMatch(row, /Falta dato/);
});

test('la tabla muestra los avisos de cada ecuación y escapa el texto', () => {
    const { input } = Form.toInput(complete());
    const html = Results.html(evaluateNutrition(input), null);
    assert.match(html, /adultos sanos de/);
    assert.match(Results.waitingHtml(['actividad'], []), /completá: actividad/);
    assert.match(Results.waitingHtml([], ['Peso']), /Revisá estos números: Peso/);
    assert.doesNotMatch(Results.waitingHtml(['<script>'], []), /<script>/);
});
