/**
 * state/planner.js - Planner: diet templates (server) and the week being edited.
 * The week belongs either to the selected template (each change is saved to
 * the template, after a short pause) or to the selected patient (saved with
 * "Guardar en paciente"). Next to the meals there is the week of physical
 * activity (exercises and activities stacked per day), saved the same way.
 */

Object.assign(State, (function() {
    const S = State;
    const SAVE_DELAY_MS = 600;

    let currentTemplateId = null;
    let dietProfile = { goal: 'maintenance', dailyTarget: 2000, planDailyTarget: 2000 };
    let working = { source: null, id: null, week: emptyWeek(), activity: emptyActivity(), items: null, foods: {}, recipes: {} };
    let saveTimer = null;
    const plannerIds = {}; // patientId -> { weekNumber: server planner id } (3c: one planner per week)
    let dirty = false; // the patient's week on screen has changes not saved yet
    let loadedPatientId = null; // the patient whose week was last loaded onto the screen (R94-08)
    // The screen changed patient: the week on it is not known to be hers until her load succeeds (R94-09)
    const forgetLoadedWeek = () => { loadedPatientId = null; };
    const lastActivity = {}; // patientId -> activity plan loaded with the week
    const lastItems = {};    // patientId -> { items, foods, recipes }: the week's lists and their values, as the server sent them

    function emptyActivity() {
        return Object.fromEntries(S.DAYS.map(d => [d, []]));
    }
    const normalizeActivity = (plan) => Object.fromEntries(S.DAYS.map(d => [d, Array.isArray(plan?.[d]) ? plan[d].map(i => ({ ...i })) : []]));

    function emptyWeek() {
        return Object.fromEntries(S.DAYS.map(d => [d, Object.fromEntries(S.VALID_MEAL_TYPES.map(m => [m, null]))]));
    }
    // Any stored week -> full week with every day and meal
    const normalize = (week) => {
        const full = emptyWeek();
        for (const day of S.DAYS) for (const meal of S.VALID_MEAL_TYPES) full[day][meal] = week?.[day]?.[meal] || null;
        return full;
    };
    const weekChanged = () => { if (working.source === 'patient') dirty = true; S.emit('weekPlan:updated', { source: working.source, id: working.id, weekPlan: getWeekPlan() }); };

    // The elements as the server sent them. Nothing is dropped for being missing from the copy (R94-02).
    const normalizeItems = (items) => (items || []).map(i => ({ ...i }));

    // The lists follow the week's recipes only when the week is edited: an unchanged meal is not touched
    function syncItemsWithWeek() {
        if (!working.items) return;
        for (const day of S.DAYS) for (const meal of S.VALID_MEAL_TYPES) {
            const id = working.week[day]?.[meal] || null;
            const first = working.items.find(i => i.day === day && i.mealType === meal && i.kind === 'recipe');
            if ((first?.recipeId || null) === id) continue;
            const replacement = id ? { kind: 'recipe', recipeId: id, customLines: null, day, mealType: meal } : null;
            if (first) {
                const at = working.items.indexOf(first);
                working.items = replacement ? working.items.map((i, k) => (k === at ? replacement : i)) : working.items.filter((_, k) => k !== at);
            } else if (replacement) {
                // A recipe added to a meal that had none goes first in it
                const at = working.items.findIndex(i => i.day === day && i.mealType === meal);
                working.items = at === -1 ? [...working.items, replacement]
                    : [...working.items.slice(0, at), replacement, ...working.items.slice(at)];
            }
        }
    }

    // After loading: the first template is the starting point
    S._onLoad(() => {
        const keep = S._data.dietTemplates.find(t => t.id === currentTemplateId);
        setCurrentTemplate((keep || S._data.dietTemplates[0])?.id || null);
    });

    // --- Templates
    const getDietTemplates = () => [...S._data.dietTemplates];
    const getDietTemplate = (id) => S._find('dietTemplates', id);
    const getCurrentTemplateId = () => currentTemplateId;
    const templatesChanged = () => S.emit('dietTemplates:updated', S._data.dietTemplates);

    function setCurrentTemplate(templateId) {
        flushTemplateSave();
        currentTemplateId = templateId;
        const template = getDietTemplate(templateId);
        if (template) dietProfile = { goal: template.goal, dailyTarget: template.dailyTarget, planDailyTarget: template.dailyTarget };
        const read = PlannerFormat.readTemplateWeek(template?.weekPlan, S.DAYS, S.VALID_MEAL_TYPES);
        working = { source: template ? 'template' : null, id: templateId, week: normalize(read.week), activity: normalizeActivity(template?.activityPlan), items: read.items, foods: {}, recipes: {} };
        S.emit('template:changed', templateId);
        S.emit('dietProfile:updated', getDietProfile());
        weekChanged();
        activityChanged();
        // A food only the template uses comes without its values: they are asked for once, so it adds up (R100-02)
        PlannerFormat.loadFoodValues(PlannerFormat.missingFoods(read.items, S.getIngredient), { api: S._api, cache: S.cacheIngredient, done: weekChanged });
    }

    async function addDietTemplate(data) {
        const template = S._put('dietTemplates', await S._api('POST', '/api/diet-templates', data));
        templatesChanged();
        return template;
    }

    async function updateDietTemplate(id, data) {
        const template = S._put('dietTemplates', await S._api('PUT', `/api/diet-templates/${encodeURIComponent(id)}`, data));
        templatesChanged();
        return template;
    }

    async function deleteDietTemplate(id) {
        await S._api('DELETE', `/api/diet-templates/${encodeURIComponent(id)}`);
        S._drop('dietTemplates', id);
        if (currentTemplateId === id) setCurrentTemplate(S._data.dietTemplates[0]?.id || null);
        templatesChanged();
        return true;
    }

    // What a template stores: format 2 when its week has lists (foods, several recipes), format 1 otherwise
    const templateWeekOf = (w) => (w.items ? PlannerFormat.writeTemplateWeek(w.items) : normalize(w.week));
    // Template weeks are saved a moment after the last change
    function scheduleTemplateSave() {
        clearTimeout(saveTimer);
        const { id, activity } = working;
        const weekPlan = templateWeekOf(working);
        saveTimer = setTimeout(() => {
            saveTimer = null;
            S._api('PUT', `/api/diet-templates/${encodeURIComponent(id)}`, { weekPlan, activityPlan: activity })
                .then(template => S._put('dietTemplates', template))
                .catch(error => UI.toastError('No se pudo guardar la semana: ' + (PlannerFormat.isBodyTooLarge(error) ? PlannerFormat.TOO_LARGE_TEXT : error.message)));
        }, SAVE_DELAY_MS);
        S._put('dietTemplates', { ...getDietTemplate(id), weekPlan, activityPlan: activity });
    }
    function flushTemplateSave() {
        if (!saveTimer) return;
        clearTimeout(saveTimer);
        saveTimer = null;
        const { id, activity } = working;
        S._api('PUT', `/api/diet-templates/${encodeURIComponent(id)}`, { weekPlan: templateWeekOf(working), activityPlan: activity }).catch(() => {});
    }
    window.addEventListener('beforeunload', flushTemplateSave);

    // --- Week being edited
    const getWeekPlan = () => normalize(working.week);
    const getDayMeals = (day) => ({ ...normalize(working.week)[day] });

    function changeWeek(update) {
        update(working.week);
        syncItemsWithWeek();
        if (working.source === 'template' && working.id) scheduleTemplateSave();
        weekChanged();
        return true;
    }

    // A meal's elements replace the meal's; the others keep their order. Works on a patient's or a template's week (the
    // template panel applies its lists here). Custom lines are only for the patient: the editor checks that before calling
    function setMealItems(day, mealType, elements) {
        if (!working.source || !S.DAYS.includes(day) || !S.VALID_MEAL_TYPES.includes(mealType)) return false;
        if (!working.items) working.items = S.DAYS.flatMap(d => S.VALID_MEAL_TYPES.filter(m => working.week[d][m]).map(m => ({ kind: 'recipe', recipeId: working.week[d][m], customLines: null, day: d, mealType: m })));
        const inMeal = (i) => i.day === day && i.mealType === mealType;
        const at = working.items.findIndex(inMeal);
        const kept = working.items.filter(i => !inMeal(i));
        const before = at === -1 ? kept.length : working.items.slice(0, at).filter(i => !inMeal(i)).length;
        working.items = [...kept.slice(0, before), ...elements.map(e => ({ ...e, day, mealType })), ...kept.slice(before)];
        const first = elements.find(e => e.kind === 'recipe');
        return changeWeek(week => { week[day][mealType] = first ? first.recipeId : null; });
    }
    const getWeekSource = () => working.source;
    // A week has meals when it has a recipe or a loose food, in its lists or in the grid (R98-03)
    const hasMeals = () => (working.items || []).length > 0 || S.DAYS.some(d => S.VALID_MEAL_TYPES.some(m => working.week[d][m]));

    const assignMeal = (day, mealType, recipeId) => (S.DAYS.includes(day) && S.VALID_MEAL_TYPES.includes(mealType)
        ? changeWeek(week => { week[day][mealType] = recipeId; }) : false);
    // × takes the whole meal, foods included (R94-03): the screen promises that, so the list must lose them too
    const removeMeal = (day, mealType) => {
        if (!S.DAYS.includes(day) || !S.VALID_MEAL_TYPES.includes(mealType)) return false;
        if (working.items) working.items = working.items.filter(i => !(i.day === day && i.mealType === mealType));
        return assignMeal(day, mealType, null);
    };
    const clearWeekPlan = () => {
        if (working.items) working.items = [];
        return changeWeek(week => { Object.assign(week, emptyWeek()); });
    };

    // Day templates and template weeks: fill only the empty meals, or replace what is there
    const usable = (meal, recipeId) => S.VALID_MEAL_TYPES.includes(meal) && recipeId && S.getRecipe(recipeId);
    function putDay(week, day, meals, replace) {
        for (const [meal, recipeId] of Object.entries(meals || {})) {
            if (usable(meal, recipeId) && (replace || !week[day][meal])) week[day][meal] = recipeId;
        }
    }
    const fillDay = (day, meals, replace = false) => (S.DAYS.includes(day)
        ? changeWeek(week => putDay(week, day, meals, replace)) : false);
    const fillWeek = (plan, replace = false) => changeWeek(week => {
        if (replace) Object.assign(week, emptyWeek());
        for (const day of S.DAYS) putDay(week, day, plan?.[day], replace);
    });

    // Show a patient's week in the grid (it is saved with "Guardar en paciente")
    // loaded: what the server sent for the week ({ items, foods, recipes }), or null for a week with no lists
    function setWeekPlan(plan, patientId, activityPlan = null, loaded = null) {
        flushTemplateSave();
        loadedPatientId = patientId;
        working = { source: 'patient', id: patientId, week: normalize(plan), activity: normalizeActivity(activityPlan),
            items: loaded ? normalizeItems(loaded.items) : null, foods: loaded?.foods || {}, recipes: loaded?.recipes || {}, weekNumber: loaded?.weekNumber || 1 };
        weekChanged();
        activityChanged();
        dirty = false; // what was loaded is what is on screen
        return true;
    }

    // --- Physical activity of the week being edited
    const activityChanged = () => { if (working.source === 'patient') dirty = true; S.emit('activityPlan:updated', { source: working.source, id: working.id, activityPlan: getActivityPlan() }); };
    const getActivityPlan = () => normalizeActivity(working.activity);
    const getDayActivities = (day) => (working.activity[day] || []).map(i => ({ ...i }));

    function changeActivity(update) {
        update(working.activity);
        if (working.source === 'template' && working.id) scheduleTemplateSave();
        activityChanged();
        return true;
    }
    // For state/planner-activity.js (loaded after this file): the week's activity changes go through here
    S._planner = { changeActivity, emptyActivity };

    // The elements of a meal: the loaded list when there is one, otherwise the week's recipe
    // A food or recipe: the copy's, or the values the server sent with the week
    const foodOf = (id) => S.getIngredient(id) || working.foods?.[id] || null;
    const recipeOf = (id) => S.getRecipe(id) || (working.recipes?.[id] ? { nutrition: working.recipes[id] } : null);
    const lookups = { food: foodOf, recipe: recipeOf };
    const foodName = (id) => foodOf(id)?.name;
    const recipeName = (id) => S.getRecipe(id)?.name;
    function getMealItems(day, meal) {
        if (working.items) return working.items.filter(i => i.day === day && i.mealType === meal).map(i => ({ ...i }));
        const id = working.week[day]?.[meal];
        return id ? [{ kind: 'recipe', recipeId: id, customLines: null, day, mealType: meal }] : [];
    }
    const getDailyCalories = (day) => Math.round(S.VALID_MEAL_TYPES.reduce((sum, meal) =>
        sum + MealTotals.totalOf(getMealItems(day, meal), lookups).calories, 0));
    const getWeeklyTotal = () => S.DAYS.reduce((sum, d) => sum + getDailyCalories(d), 0);
    const getWeeklyAverage = () => {
        const days = S.DAYS.map(getDailyCalories).filter(c => c > 0);
        return days.length ? Math.round(days.reduce((a, b) => a + b, 0) / days.length) : 0;
    };

    const getDietProfile = () => ({ ...dietProfile });
    function updateDietProfile(changes) {
        dietProfile = { ...dietProfile, ...changes };
        S.emit('dietProfile:updated', getDietProfile());
        return getDietProfile();
    }

    // --- Patient week (server planner)
    // One week of the patient (3c). A week with no planner yet is an empty one (found: false); the first save creates it
    async function loadPatientWeek(patientId, weekNumber = 1) {
        const planners = await S._api('GET', `/api/planner?patientId=${encodeURIComponent(patientId)}`);
        const planner = planners.find(p => p.weekNumber === weekNumber) || null;
        plannerIds[patientId] = Object.fromEntries(planners.map(p => [p.weekNumber, p.id]));
        lastActivity[patientId] = planner?.activityPlan || null;
        lastItems[patientId] = { items: planner?.items || [], foods: planner?.foods || {}, recipes: planner?.recipes || {}, weekNumber, found: !!planner };
        const week = emptyWeek();
        for (const meal of planner?.meals || []) {
            if (meal.recipeId && week[meal.day]) week[meal.day][meal.mealType] = meal.recipeId;
        }
        return week;
    }

    // Saves the week as the patient's planner week and as a new active plan
    // The fields the server takes for an element (ids and names are not sent back)
    const wireElement = (i) => ({ day: i.day, mealType: i.mealType, kind: i.kind, recipeId: i.recipeId ?? null, ingredientId: i.ingredientId ?? null, grams: i.grams ?? null, customLines: i.customLines ?? null });

    // Only a server answer (error.status) confirms the plan was not created; a lost reply may leave it created (R94-05)
    const planNotCreatedError = (error) => new Error(error.status ? `La semana se guardó, pero no se creó el plan: ${error.message}` : 'La semana se guardó, pero no se pudo confirmar el plan; revisá Planes antes de reintentar');

    async function savePlannerToPatient(patientId, weekPlan, dailyTarget) {
        if (!patientId) throw new Error('Elegí un paciente');
        // R94-06/08: the last week loaded for a patient is the one she may save (a template picked since does not change that)
        if (loadedPatientId !== patientId) throw new Error('La semana cargada no es de esta paciente; esperá a que cargue y volvé a guardar');
        const meals = [];
        for (const [day, slots] of Object.entries(weekPlan)) {
            for (const [mealType, recipeId] of Object.entries(slots || {})) if (recipeId) meals.push({ day, mealType, recipeId });
        }
        // A week with lists is saved whole, as lists: one recipe per meal would drop the meal's other recipes (R94-01)
        const items = working.items ? working.items.map(wireElement) : null;
        const body = items ? { items, activityPlan: getActivityPlan() } : { meals, activityPlan: getActivityPlan() };
        // Measured before anything is created on the server: a week over 2 MB creates no planner (R100-03)
        const tooLarge = PlannerFormat.tooLargeFor(body);
        if (tooLarge) throw new Error(tooLarge);
        // The week on screen is saved to its own planner (created on its first save)
        const week = working.weekNumber || 1;
        const ids = plannerIds[patientId] ||= {};
        if (!ids[week]) ids[week] = (await S._api('POST', '/api/planner', { patientId, weekNumber: week })).id;
        await S._api('PUT', `/api/planner/${ids[week]}`, body)
            .catch(error => { throw PlannerFormat.isBodyTooLarge(error) ? new Error(PlannerFormat.TOO_LARGE_TEXT) : error; });
        dirty = false;
        // Only week 1 makes the patient's plan. Weeks 2 to 4 are saved as their planners; a new plan would complete week 1's
        if (week !== 1) return null;
        // Only activity: no new plan, because the active one would be completed in its place
        if (!(items ? items.length : meals.length)) return null;
        // With lists the plan copies the week saved above (read on the server): a failure says the week is saved (R94-04)
        const plan = { name: `Planificador - ${new Date().toLocaleDateString('es-PY')}`, dietGoal: dietProfile.goal,
            dailyTarget, startDate: S._today(), notes: 'Creado desde el planificador semanal', status: 'active' };
        return S.addPatientPlan(patientId, items ? { ...plan, copyWeekFrom: ids[1] } : { ...plan, weekPlan })
            .catch(error => { throw items ? planNotCreatedError(error) : error; });
    }

    return {
        getDietTemplates, getDietTemplate, getCurrentTemplateId, setCurrentTemplate, addDietTemplate, updateDietTemplate, deleteDietTemplate,
        getWeekPlan, getDayMeals, assignMeal, setMealItems, getWeekSource, hasMeals, forgetLoadedWeek, removeMeal, clearWeekPlan, setWeekPlan, fillDay, fillWeek, refreshWeek: () => weekChanged(),
        getDailyCalories, getWeeklyTotal, getWeeklyAverage, getDietProfile, updateDietProfile,
        loadPatientWeek, savePlannerToPatient, getLoadedActivity: (patientId) => lastActivity[patientId] || null,
        getLoadedItems: (patientId) => lastItems[patientId] || null, getMealItems, getLookups: () => lookups, foodName, recipeName,
        getActivityPlan, getDayActivities,
        getWeekNumber: () => working.weekNumber || 1, hasUnsavedWeek: () => working.source === 'patient' && dirty,
        plannerIdOf: (patientId, weekNumber) => plannerIds[patientId]?.[weekNumber] || null
    };
})());
