// Formato fase2: adulto, unidades explícitas, sin coerciones ni valores clínicos predeterminados.
// Los límites numéricos son controles de carga de esta versión, no criterios de aplicabilidad de una ecuación.
const { z } = require('./index');
const { ageOn } = require('../../../frontend/public/js/civil-date');
const { EQUATION_IDS } = require('../lib/evaluation-equations');
const { ACTIVITY_FACTORS } = require('../lib/energy');
const number = (min, max) => z.number().finite().min(min).max(max);
const optional = schema => schema.nullish();
const civilDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(s => ageOn(s, s) === 0, 'Fecha de calendario inválida');

const goal = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('maintain') }).strict(),
    ...['lose', 'gain'].map(kind => z.object({
        kind: z.literal(kind), mode: z.enum(['kcal', 'percent']), value: z.number().finite().positive().max(10000)
    }).strict())
]).superRefine((v, ctx) => {
    if (v.mode === 'percent' && v.value >= 100) {
        ctx.addIssue({ code: 'custom', path: ['value'], message: 'El porcentaje tiene que ser menor a100' });
    }
});

const bodyFat = z.object({
    percent: z.number().finite().gt(0).lt(100),
    method: z.enum(['bioimpedance', 'skinfolds', 'other']), measuredOn: civilDate,
    methodDetail: z.string().trim().min(1).max(200).optional()
}).strict().superRefine((v, ctx) => {
    if (v.method === 'other' && !v.methodDetail) {
        ctx.addIssue({ code: 'custom', path: ['methodDetail'], message: 'Indicá el método' });
    }
});

const reference = z.object({
    bmi: z.union([z.literal(21), z.literal(21.5), z.literal(22), z.literal(23)]), adjust25: z.boolean()
}).strict();
const evaluationInput = z.object({
    evaluationDate: civilDate,
    weightKg: optional(number(20, 500)), heightCm: optional(number(100, 250)),
    ageYears: optional(number(18, 120).int()), dateOfBirth: optional(civilDate),
    sex: optional(z.enum(['male', 'female', 'other'])),
    bodyFat: optional(bodyFat), waistCm: optional(number(20, 300)), hipCm: optional(number(20, 300)),
    activityFactor: z.number().refine(v => Object.values(ACTIVITY_FACTORS).includes(v), 'Elegí un factor de la lista'),
    goal, reference, selectedEquation: z.enum(EQUATION_IDS).nullish()
}).strict().superRefine((v, ctx) => {
    const issue = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (v.ageYears != null && v.dateOfBirth != null) issue('ageYears', 'Usá edad o fecha de nacimiento, no ambas');
    if (v.dateOfBirth != null) {
        const age = ageOn(v.dateOfBirth, v.evaluationDate);
        if (age == null || age < 18 || age > 120) issue('dateOfBirth', 'La evaluación admite adultos de18a120años');
    }
    if (v.bodyFat && v.bodyFat.measuredOn > v.evaluationDate) issue('bodyFat', 'La medición no puede ser posterior a la evaluación');
});

module.exports = { evaluationInput };
