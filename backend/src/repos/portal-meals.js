// Patient portal, meals: what the plan puts on a day, the patient's mark for each meal
// (followed / skipped / other + note), the household measure of each ingredient, and the week's count.
// A mark keeps the recipe it was made with, so the history does not change when the plan does.
const { db } = require('../db/connection');
const { newId, nowIso } = require('../lib/http');
const { MEAL_TYPES } = require('../constants');
const { portionLabel } = require('./ingredient-details');
const { addDays, dayKeyOf, todayIso } = require('./portal-dates');
const auditLog = require('../audit/log');
const recipes = require('./recipes');

const stmts = {
    one: db.prepare('SELECT status, note, recipe_id FROM meal_checks WHERE patient_id = ? AND date = ? AND meal_type = ?'),
    upsert: db.prepare(`
        INSERT INTO meal_checks (id, patient_id, date, meal_type, status, note, recipe_id, created_at, updated_at)
        VALUES (@id, @patientId, @date, @mealType, @status, @note, @recipeId, @now, @now)
        ON CONFLICT (patient_id, date, meal_type)
        DO UPDATE SET status = excluded.status, note = excluded.note, recipe_id = excluded.recipe_id, updated_at = excluded.updated_at
    `),
    calories: db.prepare('SELECT show_calories FROM patients WHERE id = ?'),
    // Only marks: a row with status NULL is an unmarked meal
    marked: db.prepare(`
        SELECT date, meal_type, status, note FROM meal_checks
        WHERE patient_id = ? AND date BETWEEN ? AND ? AND status IS NOT NULL ORDER BY date, meal_type
    `)
};

// The elements of the plan that day (recipes and foods), in the order of the day. The planner's lists are its items;
// a planner saved before them has only its one recipe per meal (the mirror), read as elements
function plannedMealsOn(planner, date) {
    const key = dayKeyOf(date);
    const elements = planner?.items?.length
        ? planner.items
        : (planner?.meals || []).filter(m => m.recipeId).map(m => ({ ...m, kind: 'recipe' }));
    return elements
        .filter(m => m.day === key && (m.kind === 'food' ? m.ingredientId : m.recipeId))
        .sort((a, b) => MEAL_TYPES.indexOf(a.mealType) - MEAL_TYPES.indexOf(b.mealType));
}

// The meal types that have something planned on that date
const plannedTypesOn = (planner, date) => [...new Set(plannedMealsOn(planner, date).map(m => m.mealType))];

// Portions of several ingredients in one query: Map ingredientId -> [{ amount, unit, modifier, gram_weight }]
function portionsFor(ids) {
    const map = new Map();
    if (!ids.length) return map;
    const rows = db.prepare(`
        SELECT ingredient_id, amount, unit, modifier, gram_weight FROM ingredient_portions
        WHERE ingredient_id IN (${ids.map(() => '?').join(', ')}) ORDER BY sequence, id
    `).all(...ids);
    for (const row of rows) {
        if (!map.has(row.ingredient_id)) map.set(row.ingredient_id, []);
        map.get(row.ingredient_id).push(row);
    }
    return map;
}

// "1 taza, picado (160 g)" when the grams are a whole number of one household portion
// (within 5%); "2 × 1 taza (320 g)" for two. null: the patient sees grams only.
function measureOf(portions, grams) {
    for (const p of portions || []) {
        if (!p.gram_weight) continue;
        const count = Math.round(grams / p.gram_weight);
        if (count < 1 || Math.abs(grams - count * p.gram_weight) > grams * 0.05) continue;
        const label = portionLabel(p);
        return count > 1 ? `${count} × ${label} (${grams} g)` : `${label} (${grams} g)`;
    }
    return null;
}

// Recipe for the patient: name, kcal, how to make it, and each ingredient's measure. No notes.
// El profesional puede ocultar las calorías de un paciente: con withKcal en false no van en la respuesta
function recipeForPatient(orgId, recipeId, withKcal = true) {
    const recipe = recipes.getById({ orgId }, recipeId);
    if (!recipe) return null;
    const kcal = Math.round(recipe.nutrition.calories);
    const portions = portionsFor(recipe.ingredients.map(i => i.ingredientId));
    return {
        kind: 'recipe',
        name: recipe.name,
        kcal: withKcal && kcal > 0 ? kcal : null, // 0 when the ingredients have no nutrition data yet
        instructions: recipe.instructions?.trim() || null,
        ingredients: recipe.ingredients.map(i => ({
            name: i.ingredientName, grams: i.grams, measure: measureOf(portions.get(i.ingredientId), i.grams)
        }))
    };
}

// A recipe the patient changed (custom lines): its name and how to make it from the lines, not from the recipe's foods
function linesForPatient(orgId, el) {
    const recipe = recipes.getById({ orgId }, el.recipeId);
    if (!recipe) return null;
    const ids = el.customLines.map(l => l.ingredientId);
    const names = namesOf(ids);
    const portions = portionsFor(ids);
    return {
        kind: 'recipe', name: recipe.name, kcal: null, instructions: recipe.instructions?.trim() || null,
        ingredients: el.customLines.map(l => ({ name: names.get(l.ingredientId) ?? '', grams: l.grams, measure: measureOf(portions.get(l.ingredientId), l.grams) }))
    };
}

const namesOf = (ids) => new Map(ids.length
    ? db.prepare(`SELECT id, name FROM ingredients WHERE id IN (${ids.map(() => '?').join(', ')})`).all(...ids).map(r => [r.id, r.name])
    : []);

// One element of a meal for the patient: a food with its grams and household measure, or a recipe (its own, or the lines
// the patient changed). null when the recipe is not usable here
function itemForPatient(orgId, el, withKcal) {
    if (el.kind === 'food') {
        const portions = portionsFor([el.ingredientId]).get(el.ingredientId);
        return { kind: 'food', name: el.ingredientName ?? '', grams: el.grams, measure: measureOf(portions, el.grams) };
    }
    if (Array.isArray(el.customLines)) return linesForPatient(orgId, el);
    return recipeForPatient(orgId, el.recipeId, withKcal);
}

// Marks of one day keyed by meal type: { status, note }
function marksOn(patientId, date) {
    return new Map(stmts.marked.all(patientId, date, date).map(c => [c.meal_type, { status: c.status, note: c.note }]));
}

// The day's meals for the patient: every element of each meal (items), the first recipe of the meal (recipe, kept for
// the screens that show one) and the current mark (null when unmarked). A meal with nothing usable is left out
function mealsFor(orgId, planner, patientId, date) {
    const marks = marksOn(patientId, date);
    const withKcal = stmts.calories.get(patientId)?.show_calories !== 0;
    const byMeal = new Map();
    for (const el of plannedMealsOn(planner, date)) {
        if (!byMeal.has(el.mealType)) byMeal.set(el.mealType, []);
        byMeal.get(el.mealType).push(el);
    }
    return [...byMeal].map(([mealType, list]) => {
        const items = list.map(el => itemForPatient(orgId, el, withKcal)).filter(Boolean);
        return { mealType, recipe: items.find(i => i.kind === 'recipe') || null, items, check: marks.get(mealType) || null };
    }).filter(m => m.items.length);
}

// Marks a planned meal, or unmarks one that already has a row even if the plan no longer has it.
// false when there is nothing to mark. status null unmarks.
function setMealCheck(session, planner, date, mealType, status, note) {
    const meal = plannedMealsOn(planner, date).filter(m => m.mealType === mealType);
    const before = stmts.one.get(session.patientId, date, mealType);
    if (!meal.length && !(before && status === null)) return false;
    const next = { status, note: status === 'other' ? note : null };
    // The mark keeps the meal's first recipe (none when the meal has only foods, and then the old one stays)
    const recipeId = meal.find(m => m.kind === 'recipe')?.recipeId ?? before?.recipe_id ?? null;
    db.transaction(() => {
        stmts.upsert.run({
            id: newId(), patientId: session.patientId, date, mealType,
            status: next.status, note: next.note, recipeId, now: nowIso()
        });
        if ((before?.status ?? null) !== next.status || (before?.note ?? null) !== next.note) {
            auditLog.recordPatient(session, {
                action: 'meal_mark', entity: 'meal_check', entityId: `${date}|${mealType}`,
                patientId: session.patientId, changes: { date, mealType, status: next.status, note: next.note }
            });
        }
    })();
    return true;
}

// Marks in a range, for the staff's view: { date, mealType, status, note }
function mealChecksBetween(patientId, from, to) {
    return stmts.marked.all(patientId, from, to).map(c => ({ date: c.date, mealType: c.meal_type, status: c.status, note: c.note }));
}

// The last 7 full days (today - 7 .. today - 1) plus today's marks. Denominator: every mark in the
// window (as it was made) plus the meals the plan has on the past days that have no mark yet.
// Numerator: marks that are "followed". Today's unmarked meals are not counted yet.
// planner: one planner for the whole window, or a function date -> the planner of that day (the patient's cycle, 3c)
function weekMeals(planner, patientId, today = todayIso()) {
    const plannerFor = typeof planner === 'function' ? planner : () => planner;
    const from = addDays(today, -7);
    const marks = stmts.marked.all(patientId, from, today);
    const marked = new Set(marks.map(c => `${c.date}|${c.meal_type}`));
    let total = 0;
    let done = 0;
    for (let i = 0; i < 7; i++) {
        const date = addDays(from, i);
        for (const meal of plannedTypesOn(plannerFor(date), date)) if (!marked.has(`${date}|${meal}`)) total++;
    }
    for (const c of marks) {
        total++;
        if (c.status === 'followed') done++;
    }
    return { total, done };
}

module.exports = {
    mealsFor, marksOn, setMealCheck, mealChecksBetween, weekMeals, plannedMealsOn, measureOf, portionsFor
};
