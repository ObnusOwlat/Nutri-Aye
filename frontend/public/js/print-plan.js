/**
 * print-plan.js - "Plan alimentario semanal" for the patient: one block per
 * day with its meals in order, and every element of each meal (a recipe, or a
 * loose food with its grams; 3b-2c). Calories only when the option is on.
 * Empty meals are left out; an empty day says so. Optionally followed by the
 * recetario (print-recipe.js) and the shopping list (print-shopping.js).
 * The whole cycle («Todas las semanas») is in print-cycle.js.
 */

const PrintPlan = (function() {
    const esc = (v) => UI.escapeHtml(v ?? '');

    // What the sheet knows of a food or a recipe: the catalog, then the values the server sent with the week (values:
    // { foods, recipes }, the planner's own). A recipe the server sent only as its nutrition counts its calories, nothing else
    function lookupsFor(values = {}) {
        return {
            food: (id) => State.getIngredient(id) || values.foods?.[id] || null,
            recipe: (id) => State.getRecipe(id) || (values.recipes?.[id] ? { nutrition: values.recipes[id] } : null)
        };
    }
    const kcalOf = (elements, lk) => Math.round(MealTotals.totalOf(elements, lk).calories);

    // The week's elements the sheet can write: its lists (or the old one recipe per meal), without the unknown recipes
    function elementsOf(week, items, lk = lookupsFor()) {
        return ShoppingList.weekItems({ items, week, days: State.DAYS, mealTypes: State.VALID_MEAL_TYPES })
            .filter(el => (el.kind === 'food' ? el.ingredientId : lk.recipe(el.recipeId)));
    }
    const hasMeals = (week, items, lk) => elementsOf(week, items, lk).length > 0;

    // Allergies and intolerances, by the name the nutritionist gave them (no severity, no notes)
    function avoidLine(patient) {
        if (!patient) return '';
        const names = State.getAllergies(patient.id).map(c => c.name).filter(Boolean);
        return names.length ? `<strong>Alergias e intolerancias:</strong> ${esc(names.join(', '))}` : '';
    }

    // One element as the sheet writes it: a recipe by its name, a loose food with its grams
    const nameOf = (el, lk) => (el.kind === 'food'
        ? `${esc(lk.food(el.ingredientId)?.name ?? el.ingredientName ?? 'alimento')} <small>${UI.formatNumber(Math.round(Number(el.grams) || 0))} g</small>`
        : esc(Print.recipeName(lk.recipe(el.recipeId)?.name ?? 'Receta')));

    function dayBlock(day, elements, opts) {
        const mine = elements.filter(e => e.day === day);
        const rows = State.VALID_MEAL_TYPES
            .map(type => [type, mine.filter(e => e.mealType === type)])
            .filter(([, list]) => list.length);
        const kcal = opts.calories && rows.length ? kcalOf(mine, opts.lk) : null;
        return `
            <div class="pdoc-day pdoc__block">
                <h3>${esc(UI.label('day', day))}${kcal != null ? ` <small>${UI.formatCalories(kcal)}</small>` : ''}</h3>
                ${rows.length ? `<dl>${rows.map(([type, list]) => `
                    <dt>${esc(UI.label('mealType', type))}</dt>
                    <dd>${list.map(el => `${nameOf(el, opts.lk)}${opts.calories ? ` <small>${UI.formatCalories(kcalOf([el], opts.lk))}</small>` : ''}`).join('<br>')}</dd>`).join('')}
                </dl>` : '<p class="pdoc__muted">Sin comidas indicadas</p>'}
            </div>`;
    }

    // The seven days of a week and its daily average (opts.lk: the lookups; opts.calories)
    function grid(elements, opts) {
        const days = State.DAYS.map(d => dayBlock(d, elements, opts)).join('');
        const withMeals = State.DAYS.filter(d => elements.some(e => e.day === d));
        const average = opts.calories && withMeals.length
            ? withMeals.reduce((sum, d) => sum + kcalOf(elements.filter(e => e.day === d), opts.lk), 0) / withMeals.length : null;
        return `<div class="pdoc-week">${days}</div>
                ${average != null ? `<p class="pdoc-week__avg">Promedio diario: <strong>${UI.formatCalories(average)}</strong></p>` : ''}`;
    }

    // data: { week, items, patient, values }; opts: the dialog's options
    function html({ week, items, patient, values }, opts) {
        const o = { ...opts, lk: lookupsFor(values) };
        const elements = elementsOf(week, items, o.lk);
        const recipeIds = [...new Set(elements.filter(e => e.kind !== 'food').map(e => e.recipeId))];
        const body = `
            <section class="pdoc__section">${grid(elements, o)}</section>
            ${o.recipes ? PrintRecipe.recetario(recipeIds, o) : ''}
            ${o.shopping ? PrintShopping.section(week, items, undefined, values) : ''}`;
        return Print.page({ title: 'Plan alimentario semanal', subtitle: avoidLine(patient), patient, body });
    }

    // Document for PrintDialog; week = { monday: { breakfast: recipeId, ... }, ... }; items = the week's lists when there are any.
    // cycle (print-cycle.js): the four weeks, for «Todas las semanas»; without it the document is the week alone
    function doc({ week, items, patient, cycle = null }) {
        return {
            id: 'plan',
            label: 'Plan alimentario semanal',
            options: ['calories', 'recipes', 'notes', 'shopping'],
            cycle: !!cycle,
            build: (opts) => {
                if (cycle && opts.scope === 'all') return PrintCycle.planResult(cycle, opts, patient);
                if (!hasMeals(week, items)) throw new Error(patient ? 'La semana del paciente no tiene comidas guardadas' : 'La semana no tiene comidas');
                return { title: Print.fileTitle('Plan semanal', patient), html: html({ week, items, patient }, opts) };
            }
        };
    }

    // Planner button: the week as it is on screen (saved or not), with or without patient.
    // With a patient, her four weeks come too («Todas las semanas»); the week on screen replaces its saved one
    async function fromPlanner() {
        const patient = State.getPatient(PlannerPatient.getSelectedId()) || null;
        const week = State.getWeekPlan();
        const items = State.DAYS.flatMap(d => State.VALID_MEAL_TYPES.flatMap(m => State.getMealItems(d, m)));
        const onPatient = State.getWeekSource() === 'patient';
        const cycle = patient ? await PrintCycle.forPatient(patient.id, { number: State.getWeekNumber(), week, items, onPatient }) : null;
        const docs = [doc({ week, items, patient, cycle }), PrintShopping.doc({ week, items, patient, cycle }),
            PrintActivity.doc({ plan: State.getActivityPlan(), patient })];
        if (State.getMode() === 'activity') docs.unshift(docs.pop()); // in Actividad mode it comes first
        PrintDialog.open({ title: 'Imprimir semana', docs, cycle });
    }

    return { doc, html, grid, fromPlanner, hasMeals, elementsOf, lookupsFor, avoidLine };
})();
