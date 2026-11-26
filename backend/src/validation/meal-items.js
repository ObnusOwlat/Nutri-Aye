// Elementos de una comida (lista): forma y topes. Los topes se cuentan antes de zod (como la carga de alimentos):
// un arreglo enorme no llega a validarse.
const { z } = require('./index');
const { DAYS, MEAL_TYPES } = require('../constants');
const { HttpError } = require('../lib/http');

const LIMITS = { perMeal: 10, customLines: 40, perWeek: 7 * MEAL_TYPES.length * 10 };
const tooLarge = (message) => new HttpError(413, message, 'PAYLOAD_TOO_LARGE');

const id = z.string().min(1).max(64);
const grams = z.coerce.number().positive().max(5000);

// A receta is a recipe (custom_lines allowed: the patient's own ingredients); a food is a food with grams
function shape(withLines) {
    return (el, ctx) => {
        if (el.kind === 'recipe') {
            if (!el.recipeId) ctx.addIssue({ code: 'custom', message: 'La receta necesita recipeId' });
            if (el.ingredientId || el.grams != null) ctx.addIssue({ code: 'custom', message: 'Una receta no lleva alimento ni gramos' });
        } else {
            if (!el.ingredientId) ctx.addIssue({ code: 'custom', message: 'El alimento necesita ingredientId' });
            if (el.grams == null) ctx.addIssue({ code: 'custom', message: 'El alimento necesita gramos' });
            if (el.recipeId || (withLines && el.customLines)) ctx.addIssue({ code: 'custom', message: 'Un alimento no lleva receta' });
        }
    };
}

const line = z.object({ ingredientId: id, grams });
const element = z.object({
    day: z.enum(DAYS), mealType: z.enum(MEAL_TYPES), kind: z.enum(['recipe', 'food']),
    recipeId: id.nullish(), ingredientId: id.nullish(), grams: grams.nullish(),
    customLines: z.array(line).max(LIMITS.customLines).nullish()
}).superRefine(shape(true));

// Templates: no custom_lines (they belong to the patient)
// strict: a key the templates do not allow (customLines) is refused, not dropped in silence
const templateElement = z.object({
    kind: z.enum(['recipe', 'food']), recipeId: id.nullish(), ingredientId: id.nullish(), grams: grams.nullish()
}).strict().superRefine(shape(false));

const itemList = z.array(element).max(LIMITS.perWeek);

// Old format: { day: { meal: recipeId } }. New format (version 2): { version: 2, days: { day: { meal: [elements] } } }
const weekPlanV1 = z.record(z.enum(DAYS), z.record(z.enum(MEAL_TYPES), z.string().max(64).nullable()));
const weekPlanV2 = z.object({
    version: z.literal(2),
    days: z.record(z.enum(DAYS), z.record(z.enum(MEAL_TYPES), z.array(templateElement).max(LIMITS.perMeal)))
});
const weekPlan = z.union([weekPlanV1, weekPlanV2]);

// Calls fn(slot, element) for each element of a body, without building a copy of the lists.
// fn returns false to stop early (the count stops as soon as the limit is passed).
function forEachElement(body, fn) {
    let stopped = false;
    const visit = (slot, el) => { if (!stopped && fn(slot, el) === false) stopped = true; };
    if (Array.isArray(body?.items)) for (const el of body.items) { visit(`${el?.day}|${el?.mealType}`, el); if (stopped) return; }
    const wp = body?.weekPlan;
    if (wp && typeof wp === 'object' && wp.version === 2 && wp.days && typeof wp.days === 'object') {
        for (const [day, meals] of Object.entries(wp.days)) {
            for (const [meal, list] of Object.entries(meals || {})) {
                if (!Array.isArray(list)) continue;
                for (const el of list) { visit(`${day}|${meal}`, el); if (stopped) return; }
            }
        }
    }
}

// Middleware: refuses an over-sized list with 413 before zod runs. The count stops at the limit; the per-meal and
// custom-line checks only run once the total is within the week's limit.
function capMealItems(req, res, next) {
    try {
        let total = 0;
        forEachElement(req.body, () => (++total <= LIMITS.perWeek));
        if (total > LIMITS.perWeek) return next(tooLarge(`La semana tiene más de ${LIMITS.perWeek} elementos; el máximo es ${LIMITS.perWeek}`));
        const perSlot = new Map();
        let refused = null;
        forEachElement(req.body, (slot, el) => {
            const n = (perSlot.get(slot) || 0) + 1;
            perSlot.set(slot, n);
            if (n > LIMITS.perMeal) refused = `Una comida tiene más de ${LIMITS.perMeal} elementos`;
            else if (Array.isArray(el?.customLines) && el.customLines.length > LIMITS.customLines) {
                refused = `Una receta tiene más de ${LIMITS.customLines} líneas de ingredientes`;
            }
            return refused === null;
        });
        if (refused) return next(tooLarge(refused));
        next();
    } catch (err) {
        next(err);
    }
}

module.exports = { LIMITS, element, itemList, templateElement, weekPlan, weekPlanV2, capMealItems };
