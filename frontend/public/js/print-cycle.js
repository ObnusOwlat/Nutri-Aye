/**
 * print-cycle.js - «Todas las semanas» of the patient's cycle (3c): one print with every week.
 * Each week with meals is a block «Semana N» with its days and its daily average; a week with no
 * meals is named in one line and not printed. The recetario goes once for the whole cycle, and the
 * shopping list one per week. The week on screen goes as it is on screen; the others as they are saved.
 */

const PrintCycle = (function() {
    const enc = encodeURIComponent;

    // The meal grid of a week (day -> meal -> recipeId) from the planner's meals; the lists (items) are what counts when there are any
    function gridOf(meals = []) {
        const week = {};
        for (const m of meals) if (m.recipeId) { week[m.day] ||= {}; week[m.day][m.mealType] = m.recipeId; }
        return week;
    }

    // Every week of the cycle, 1 to N. N: the cycle's weeks, or the highest planner number when that is more.
    // screen: { number, week, items, onPatient } of the week on screen. It replaces the saved week N only when it is
    // the patient's week (onPatient): a template on screen does not touch what she has saved
    async function load(patientId, screen = null) {
        let count = 1;
        try { count = (await State.loadCycle(patientId))?.weeks || 1; } catch { /* without a cycle the planners say how many */ }
        const planners = await State._api('GET', `/api/planner?patientId=${enc(patientId)}`);
        count = Math.max(count, ...planners.map(p => p.weekNumber), 1);
        const weeks = Array.from({ length: count }, (_, i) => {
            const number = i + 1;
            const planner = planners.find(p => p.weekNumber === number) || null;
            return { number, found: !!planner, week: gridOf(planner?.meals), items: planner?.items || [],
                values: { foods: planner?.foods || {}, recipes: planner?.recipes || {} } };
        });
        if (screen?.onPatient && screen.number <= count) {
            weeks[screen.number - 1] = { number: screen.number, found: true, week: screen.week, items: screen.items, values: {} };
        }
        return weeks;
    }

    // The dialog offers «Todas las semanas» only when the cycle has more than one week
    const hasCycle = (weeks) => weeks.length > 1;

    // For the dialog and the documents: the weeks, the one that is «esta semana», and whether it has changes not saved
    async function forPatient(patientId, screen = null) {
        try {
            const weeks = await load(patientId, screen);
            return { weeks, current: screen?.number ?? 1, fromTemplate: !!screen && !screen.onPatient,
                unsaved: !!screen?.onPatient && State.hasUnsavedWeek() };
        } catch (error) {
            UI.toastError('No se pudo cargar el ciclo del paciente: ' + error.message);
            return null;
        }
    }

    // Values of every week together (the lookups of the whole document)
    const valuesOf = (weeks) => ({
        foods: Object.assign({}, ...weeks.map(w => w.values.foods)),
        recipes: Object.assign({}, ...weeks.map(w => w.values.recipes))
    });

    // The elements of one week, with the document's lookups
    const elementsOfWeek = (w, lk) => PrintPlan.elementsOf(w.week, w.items, lk);

    // "Semana 3: sin comidas indicadas" for a week with nothing to print; otherwise its block. Every block after the
    // first starts on a new page; the first one follows the patient's header
    function weekBlock(w, opts, first) {
        const elements = elementsOfWeek(w, opts.lk);
        if (!elements.length) return `<section class="pdoc__section"><p class="pdoc__muted">Semana ${w.number}: sin comidas indicadas</p></section>`;
        const brk = first ? '' : ' pdoc__section--break';
        return `<section class="pdoc__section${brk} pdoc-cycle-week"><h2>Semana ${w.number}</h2>${PrintPlan.grid(elements, opts)}</section>`;
    }

    // The whole cycle: a block per week, the recetario once, then the lists of each week
    function planResult(cycle, opts, patient) {
        const weeks = cycle.weeks;
        const lk = PrintPlan.lookupsFor(valuesOf(weeks));
        const o = { ...opts, lk };
        const withMeals = weeks.filter(w => elementsOfWeek(w, lk).length);
        if (!withMeals.length) throw new Error(patient ? 'El ciclo del paciente no tiene comidas guardadas' : 'El ciclo no tiene comidas');
        const recipeIds = withMeals.flatMap(w => elementsOfWeek(w, lk).filter(e => e.kind !== 'food').map(e => e.recipeId));
        const body = `
            ${weeks.map((w, i) => weekBlock(w, o, i === 0)).join('')}
            ${o.recipes ? PrintRecipe.recetario([...new Set(recipeIds)], o) : ''}
            ${o.shopping ? withMeals.map(w => PrintShopping.section(w.week, w.items, `Lista de compras · Semana ${w.number}`, valuesOf(weeks))).join('') : ''}`;
        return {
            title: Print.fileTitle(`Plan alimentario · ${weeks.length} semanas`, patient),
            html: Print.page({ title: `Plan alimentario · ${weeks.length} semanas`, subtitle: PrintPlan.avoidLine(patient), patient, body })
        };
    }

    // The lists alone, one per week that has meals
    function shoppingResult(cycle, patient) {
        const values = valuesOf(cycle.weeks);
        const lk = PrintPlan.lookupsFor(values);
        const withMeals = cycle.weeks.filter(w => elementsOfWeek(w, lk).length);
        if (!withMeals.length) throw new Error(patient ? 'El ciclo del paciente no tiene comidas guardadas' : 'El ciclo no tiene comidas');
        return {
            title: Print.fileTitle('Lista de compras · ciclo', patient),
            html: Print.page({ title: 'Lista de compras', subtitle: `Para las ${cycle.weeks.length} semanas del plan alimentario`, patient,
                body: withMeals.map(w => PrintShopping.section(w.week, w.items, `Semana ${w.number}`, values)).join('') })
        };
    }

    return { load, forPatient, hasCycle, planResult, shoppingResult };
})();
