// Anamnesis: the form's answers are free-shaped, so the server keeps only text, numbers,
// booleans, lists and objects, within size and depth limits. Activity is validated as the patient's.
const { z } = require('./index');
const { ACTIVITY_LEVELS } = require('../constants');

const MAX_DEPTH = 4;
const MAX_TEXT = 2000;
const MAX_KEYS = 80;
const MAX_LIST = 50;
const KEY = /^[A-Za-z0-9_]{1,60}$/;

function clean(value, depth = 0) {
    if (value == null) return null;
    if (typeof value === 'string') return value.slice(0, MAX_TEXT).trim();
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'boolean') return value;
    if (depth >= MAX_DEPTH) return null;
    if (Array.isArray(value)) return value.slice(0, MAX_LIST).map(v => clean(v, depth + 1));
    if (typeof value === 'object') {
        return Object.fromEntries(Object.entries(value)
            .filter(([key]) => KEY.test(key))
            .slice(0, MAX_KEYS)
            .map(([key, v]) => [key, clean(v, depth + 1)]));
    }
    return null;
}

const emptyToNull = (schema) => z.preprocess(v => (v === '' ? null : v), schema.nullish());
const measure = (max) => emptyToNull(z.coerce.number().min(0).max(max));

// Activity as the patient's record keeps it (goals and the rest are merged, not replaced)
const physicalActivity = z.object({
    active: z.boolean().optional(),
    level: emptyToNull(z.enum(ACTIVITY_LEVELS)),
    frequency: measure(7),
    duration: measure(600),
    caloriesBurned: measure(50000),
    types: emptyToNull(z.string().max(300))
}).optional();

const anamnesisSave = z.object({
    data: z.any().refine(v => v && typeof v === 'object' && !Array.isArray(v), 'Formato inválido')
        .transform(v => clean(v)),
    physicalActivity
});

module.exports = { anamnesisSave, clean };
