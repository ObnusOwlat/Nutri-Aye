// Weekly planner per patient (meals replaced in one transaction). The consultorio
// is the patient's: every query joins patients.org_id. "Delete" deactivates.
const { db } = require('../db/connection');
const { camelizeRow, parseJson } = require('../transforms');
const { newId, nowIso } = require('../lib/http');
const mealItems = require('./meal-items');
const patientCycle = require('./patient-cycle');

const PLANNER_SELECT = `
    SELECT wp.id, wp.patient_id, wp.template_id, wp.week_number, wp.activity_plan, wp.created_at, wp.updated_at,
           p.first_name || ' ' || p.last_name AS patient_name
    FROM week_planner wp JOIN patients p ON wp.patient_id = p.id
    WHERE p.org_id = @orgId AND wp.deactivated_at IS NULL
`;

const stmts = {
    byId: db.prepare(`${PLANNER_SELECT} AND wp.id = @id`),
    insert: db.prepare('INSERT INTO week_planner (id, patient_id, template_id, week_number, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'),
    touch: db.prepare(`
        UPDATE week_planner SET patient_id = COALESCE(@patientId, patient_id),
            template_id = COALESCE(@templateId, template_id),
            activity_plan = COALESCE(@activityPlan, activity_plan), updated_at = @now
        WHERE id = @id
    `),
    deactivate: db.prepare('UPDATE week_planner SET deactivated_at = @now, deactivated_by = @userId WHERE id = @id AND deactivated_at IS NULL'),
    recipeUsable: db.prepare('SELECT 1 FROM recipes WHERE id = @id AND (org_id IS NULL OR org_id = @orgId) AND deactivated_at IS NULL')
};

// Values of the foods and recipes the weeks use, read from the server (retired or not): the copy of the browser does
// not have all of them (a food used only in a meal, a deactivated recipe), and they still count. Only the consultorio's
// own rows and the common catalog are read.
function valuesOf(elements, orgId) {
    const foodIds = new Set();
    const recipeIds = new Set();
    for (const el of elements) {
        if (el.ingredientId) foodIds.add(el.ingredientId);
        if (el.recipeId) recipeIds.add(el.recipeId);
        for (const line of el.customLines || []) foodIds.add(line.ingredientId);
    }
    const foods = {};
    if (foodIds.size) {
        const marks = [...foodIds].map(() => '?').join(',');
        for (const row of db.prepare(`SELECT * FROM ingredients WHERE id IN (${marks}) AND (org_id IS NULL OR org_id = ?)`).all(...foodIds, orgId)) {
            foods[row.id] = camelizeRow(row);
        }
    }
    const recipes = {};
    if (recipeIds.size) {
        const marks = [...recipeIds].map(() => '?').join(',');
        const rows = db.prepare(`SELECT n.recipe_id, n.total_calories, n.total_protein, n.total_carbs, n.total_fat
            FROM v_recipe_nutrition n JOIN recipes r ON r.id = n.recipe_id
            WHERE n.recipe_id IN (${marks}) AND (r.org_id IS NULL OR r.org_id = ?)`).all(...recipeIds, orgId);
        for (const r of rows) recipes[r.recipe_id] = { calories: r.total_calories || 0, protein: r.total_protein || 0, carbs: r.total_carbs || 0, fat: r.total_fat || 0 };
    }
    return { foods, recipes };
}

// The ids of foods and recipes one week uses
function idsOf(elements) {
    const foodIds = new Set();
    const recipeIds = new Set();
    for (const el of elements) {
        if (el.ingredientId) foodIds.add(el.ingredientId);
        if (el.recipeId) recipeIds.add(el.recipeId);
        for (const line of el.customLines || []) foodIds.add(line.ingredientId);
    }
    return { foodIds, recipeIds };
}

const pick = (map, ids) => Object.fromEntries([...ids].filter(id => id in map).map(id => [id, map[id]]));

function withMeals(planners, orgId) {
    if (!planners.length) return [];
    const ids = planners.map(p => p.id);
    const meals = db.prepare(`
        SELECT wpm.planner_id, wpm.id, wpm.day, wpm.meal_type, wpm.recipe_id, r.name AS recipe_name
        FROM week_planner_meals wpm LEFT JOIN recipes r ON wpm.recipe_id = r.id
        WHERE wpm.planner_id IN (${ids.map(() => '?').join(',')})
        ORDER BY wpm.rowid
    `).all(...ids);
    const items = mealItems.listActive('planner', ids);
    // Values of the foods and recipes the weeks use, from the server, retired or not: the copy of the browser
    // does not have all of them (a food used only in a meal, a deactivated recipe), and they still count
    const { foods, recipes } = valuesOf([...items.values()].flat(), orgId);
    return planners.map(({ activity_plan: activity, ...p }) => {
        // Read once for all the weeks, but each week gets only what it uses (not the whole consultorio's map, repeated: R94-07)
        const mine = idsOf(items.get(p.id) || []);
        return {
            ...camelizeRow(p),
            activityPlan: parseJson(activity, null),
            // Rows with no recipe are the old table's mirror of an emptied meal: the old API never returned them
            meals: meals.filter(m => m.planner_id === p.id && m.recipe_id)
                .map(m => ({ id: m.id, day: m.day, mealType: m.meal_type, recipeId: m.recipe_id, recipeName: m.recipe_name })),
            items: items.get(p.id),
            foods: pick(foods, mine.foodIds),
            recipes: pick(recipes, mine.recipeIds)
        };
    });
}

function list(ctx, { patientId } = {}) {
    const rows = patientId
        ? db.prepare(`${PLANNER_SELECT} AND wp.patient_id = @patientId ORDER BY wp.updated_at DESC`).all({ orgId: ctx.orgId, patientId })
        : db.prepare(`${PLANNER_SELECT} ORDER BY wp.updated_at DESC`).all({ orgId: ctx.orgId });
    return withMeals(rows, ctx.orgId);
}

function getById(ctx, id) {
    const row = stmts.byId.get({ id, orgId: ctx.orgId });
    return row ? withMeals([row], ctx.orgId)[0] : null;
}

// The route checks that the patient belongs to the consultorio
// One active planner per week of a patient: asking for a week that exists gives that planner back, no second one
function create(ctx, { patientId, templateId, weekNumber = 1 }) {
    const existing = list(ctx, { patientId }).find(p => p.weekNumber === weekNumber);
    if (existing) return existing;
    const id = newId();
    const now = nowIso();
    stmts.insert.run(id, patientId, templateId ?? null, weekNumber, now, now);
    return getById(ctx, id);
}

// The planner that holds the week of a date for the patient, through her cycle (3c). null when that week has none yet
function plannerOn(ctx, patientId, date) {
    const { week } = patientCycle.weekOn(patientCycle.get(patientId), date);
    return list(ctx, { patientId }).find(p => p.weekNumber === week) || null;
}

// Ids of recipes in meals the consultorio cannot use (skipped and reported)
const missingRecipes = (ctx, meals = []) => meals.map(m => m.recipeId)
    .filter(id => id && !stmts.recipeUsable.get({ id, orgId: ctx.orgId }));

// items: the new format (the whole week, as lists). meals: the old format, one recipe per meal.
// Neither deletes rows: what leaves is deactivated, and the old table is mirrored without DELETE.
const update = db.transaction((ctx, id, { patientId, templateId, meals, items, activityPlan }) => {
    if (!getById(ctx, id)) return null;
    const now = nowIso();
    stmts.touch.run({ id, patientId: patientId ?? null, templateId: templateId ?? null, activityPlan: activityPlan ? JSON.stringify(activityPlan) : null, now });
    if (items) mealItems.applyItems('planner', id, items, ctx);
    else if (meals) mealItems.applyRecipes('planner', id, mealsToWeek(meals), ctx);
    if (items || meals) mealItems.mirror('planner', id);
    return getById(ctx, id);
});

// [{ day, mealType, recipeId }] -> { day: { mealType: recipeId } }
const mealsToWeek = (meals) => meals.reduce((week, m) => {
    (week[m.day] ||= {})[m.mealType] = m.recipeId || null;
    return week;
}, {});

const deactivate = (ctx, id) => !!getById(ctx, id) && stmts.deactivate.run({ id, userId: ctx.userId, now: nowIso() }).changes > 0;

module.exports = { list, getById, create, update, deactivate, missingRecipes, plannerOn };
