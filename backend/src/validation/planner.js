// Weekly planner
const { z, requiredText, optionalText, isoDate } = require('./index');
const { MEAL_TYPES, DAYS } = require('../constants');
const { activityPlan } = require('./activity');
const { itemList } = require('./meal-items');

const week = z.coerce.number().int().min(1).max(4);

const plannerCreate = z.object({
    patientId: requiredText(64),
    templateId: optionalText(64),
    weekNumber: week.optional()
});

// Copy: the week's content goes to another week of the same patient
const plannerCopy = z.object({ toWeek: week });

// The cycle: how many weeks (1 to 4) and the day it starts. restart: starts again today
const patientCycle = z.object({
    weeks: week.optional(),
    startDate: isoDate.nullable().optional(),
    restart: z.boolean().optional()
}).strict();

const plannerUpdate = z.object({
    patientId: requiredText(64).optional(),
    templateId: optionalText(64),
    meals: z.array(z.object({
        day: z.enum(DAYS),
        mealType: z.enum(MEAL_TYPES),
        recipeId: optionalText(64)
    })).max(7 * MEAL_TYPES.length * 10).optional(),
    items: itemList.optional(),
    activityPlan: activityPlan.optional()
});

module.exports = { plannerCreate, plannerUpdate, plannerCopy, patientCycle };
