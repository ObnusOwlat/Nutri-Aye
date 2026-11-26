/**
 * planner-format.js - How a week is read from and written to the server (3b-2b), as pure functions.
 * A diet template's week comes in two formats: format 1 ({ day: { meal: recipeId } }, one recipe per meal) and format 2
 * ({ version: 2, days: { day: { meal: [elements] } } }, lists with foods). The server keeps format 2 only when a meal
 * has foods or several elements. Also: the size limit of the planner's bodies (2 MB, as in backend/src/middleware/body-limits.js),
 * and the values of the foods a template uses that the loaded catalog may not have.
 */
const PlannerFormat = (function() {
    const LIMIT_BYTES = 2 * 1024 * 1024;
    const TOO_LARGE_TEXT = 'La semana pasa de 2 MB y no se guardó: quitá comidas o alimentos, o dividí la semana';
    // The fields a template's element may carry (the server refuses any other key)
    const pick = (el) => ({ kind: el.kind, recipeId: el.recipeId ?? null, ingredientId: el.ingredientId ?? null, grams: el.grams ?? null });

    // Stored week -> the week on screen (first recipe per meal) and, for format 2, the lists (null for format 1)
    function readTemplateWeek(stored, days, meals) {
        if (stored?.version !== 2) return { week: stored, items: null };
        const week = {};
        const items = [];
        for (const day of days) {
            for (const meal of meals) {
                const list = stored.days?.[day]?.[meal] || [];
                for (const el of list) items.push({ ...pick(el), customLines: null, day, mealType: meal });
                const first = list.find(el => el.kind === 'recipe');
                if (first) (week[day] ||= {})[meal] = first.recipeId;
            }
        }
        return { week, items };
    }

    // Every element of a stored week, in day and meal order, whatever its format (format 1: one recipe per meal)
    function templateElements(stored, days, meals) {
        const read = readTemplateWeek(stored, days, meals);
        if (read.items) return read.items;
        return days.flatMap(day => meals.filter(meal => stored?.[day]?.[meal])
            .map(meal => ({ ...pick({ kind: 'recipe', recipeId: stored[day][meal] }), customLines: null, day, mealType: meal })));
    }

    // What to write into one day when a template is applied. A meal the template has takes its elements when it is
    // empty, or always when replacing. A meal the template lacks is cleared only when the whole week is replaced.
    // current: meal -> its elements now. Returns only the meals to write: meal -> elements (without day and meal).
    function dayPlan(elements, current, meals, replace, clearAbsent = false) {
        const writes = {};
        for (const meal of meals) {
            const mine = elements.filter(e => e.mealType === meal).map(e => ({ ...pick(e), customLines: null }));
            if (mine.length) {
                if (replace || !(current?.[meal] || []).length) writes[meal] = mine;
            } else if (replace && clearAbsent) writes[meal] = [];
        }
        return writes;
    }

    // The lists of the week on screen -> format 2, with only the fields a template keeps
    function writeTemplateWeek(items) {
        const days = {};
        for (const item of items) (((days[item.day] ||= {})[item.mealType]) ||= []).push(pick(item));
        return { version: 2, days };
    }

    // UTF-8 bytes of a text, counted by code point (no TextEncoder: the same code runs in the browser and in the tests)
    const utf8Bytes = (text) => {
        let n = 0;
        for (const ch of text) { const c = ch.codePointAt(0); n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; }
        return n;
    };
    // Size of a planner body, as the server counts it (bytes of the JSON); null when it fits
    function tooLargeFor(body) {
        return utf8Bytes(JSON.stringify(body)) > LIMIT_BYTES ? TOO_LARGE_TEXT : null;
    }
    // A 413 about bytes. The server also answers 413 for element caps (10 per meal, 40 lines, 420 a week): those keep their message
    const isBodyTooLarge = (error) => error?.status === 413 && /no puede pasar de 2 MB|demasiado grande/.test(error.message || '');

    // Foods of the elements that the loaded catalog does not have yet
    const missingFoods = (items, known) => [...new Set((items || [])
        .filter(i => i.kind === 'food' && i.ingredientId && !known(i.ingredientId)).map(i => i.ingredientId))];

    // Asks the server for each missing food and caches it. Best effort: a food that cannot be fetched is skipped and the
    // week still opens, so this never rejects
    async function loadFoodValues(ids, { api, cache, done }) {
        let found = 0;
        try {
            const foods = await Promise.all(ids.map(id => api('GET', `/api/ingredients/${encodeURIComponent(id)}`).catch(() => null)));
            for (const food of foods) if (food) { cache(food); found++; }
        } catch {
            return 0;
        }
        if (found) done();
        return found;
    }

    // A day's meals (meal -> its elements) as a day template keeps them: format 1 (one recipe per meal) when every meal is
    // a single recipe, format 2 (lists) otherwise. Empty meals are left out
    function dayMealsToStore(lists) {
        const filled = Object.entries(lists || {}).filter(([, list]) => list?.length);
        const simple = filled.every(([, list]) => list.length === 1 && list[0].kind === 'recipe');
        if (simple) return Object.fromEntries(filled.map(([meal, list]) => [meal, list[0].recipeId]));
        return { version: 2, meals: Object.fromEntries(filled.map(([meal, list]) => [meal, list.map(pick)])) };
    }

    // A day template's meals as elements, whatever its format (format 1: one recipe per meal)
    function elementsOfDayTemplate(stored) {
        if (stored?.version !== 2) {
            return Object.entries(stored || {}).filter(([, recipeId]) => recipeId)
                .map(([meal, recipeId]) => ({ ...pick({ kind: 'recipe', recipeId }), customLines: null, mealType: meal }));
        }
        return Object.entries(stored.meals || {}).flatMap(([meal, list]) => (list || []).map(el => ({ ...pick(el), customLines: null, mealType: meal })));
    }

    // The one path every apply from the template panel takes (a day or a week). The foods the elements use get their values
    // first (R100-02, the request is not awaited: the week redraws when they arrive), then each day is written meal by meal.
    // deps: meals, current(day) -> meal -> its elements, write(day, meal, list), loadValues(elements)
    function applyTemplateDays(elementsByDay, { replace, clearAbsent, meals, current, write, loadValues }) {
        loadValues(Object.values(elementsByDay).flat());
        for (const [day, elements] of Object.entries(elementsByDay)) {
            const writes = dayPlan(elements, current(day), meals, replace, clearAbsent);
            for (const [meal, list] of Object.entries(writes)) write(day, meal, list);
        }
    }

    // 3b-2c, the patient's plan. Its week is the lists the server sends (plan.items). A plan kept as one recipe per meal
    // (weekPlan) reads the same way. days and meals are the State's constants
    function planElements(plan, days, meals) {
        if (Array.isArray(plan?.items)) return plan.items;
        return templateElements(plan?.weekPlan, days, meals);
    }

    // Changing the recipe of one meal of a patient's plan ("Elegir receta"): its first recipe is replaced, or removed when
    // recipeId is null, or added at the head of the meal when it has none. The meal's foods and other recipes stay where
    // they are, and the other meals are not touched. Returns a new list
    function replaceMealRecipe(items, day, meal, recipeId) {
        const list = items || [];
        const first = list.find(i => i.day === day && i.mealType === meal && i.kind === 'recipe');
        if (first && recipeId === first.recipeId) return list.slice();
        const next = recipeId ? { ...pick({ kind: 'recipe', recipeId }), customLines: null, day, mealType: meal } : null;
        if (!first) return next ? [next, ...list] : list.slice();
        return list.flatMap(i => (i === first ? (next ? [next] : []) : [i]));
    }

    // The week as the server takes it on a patient's plan: day, meal and what each element keeps (a food has no custom lines)
    function planWeekPayload(items) {
        return (items || []).map(i => ({ day: i.day, mealType: i.mealType, ...pick(i), customLines: i.kind === 'recipe' ? (i.customLines ?? null) : null }));
    }

    return { LIMIT_BYTES, TOO_LARGE_TEXT, readTemplateWeek, templateElements, dayPlan, writeTemplateWeek, tooLargeFor, isBodyTooLarge, missingFoods, loadFoodValues, dayMealsToStore, elementsOfDayTemplate, applyTemplateDays, planElements, replaceMealRecipe, planWeekPayload };
})();
