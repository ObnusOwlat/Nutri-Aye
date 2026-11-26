// Meal day templates (planner). Two formats: one recipe per meal ({ breakfast: recipeId }), and lists of elements per
// meal ({ version: 2, meals: { lunch: [elements] } }) for a day with foods or several recipes in a meal.
const { z, requiredText, text } = require('./index');
const { MEAL_TYPES } = require('../constants');
const { templateElement, LIMITS } = require('./meal-items');

const mealsV1 = z.record(z.enum(MEAL_TYPES), z.string().max(64).nullable())
    .refine(m => Object.values(m).some(Boolean), 'La plantilla necesita al menos una comida');

const mealsV2 = z.object({
    version: z.literal(2),
    meals: z.record(z.enum(MEAL_TYPES), z.array(templateElement).max(LIMITS.perMeal))
}).refine(m => Object.values(m.meals).some(list => list && list.length), 'La plantilla necesita al menos una comida');

const meals = z.union([mealsV1, mealsV2]);

const dayTemplateCreate = z.object({
    name: requiredText(120),
    description: text(500).nullish(),
    meals
});

const dayTemplateUpdate = dayTemplateCreate.partial();

module.exports = { dayTemplateCreate, dayTemplateUpdate };
