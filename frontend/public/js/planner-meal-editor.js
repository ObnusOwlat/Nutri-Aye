/**
 * planner-meal-editor.js - Editor of one meal of a patient's week (3b-2b). The recipes' ingredients can be changed
 * for this patient only (her own lines); the recipe in the catalog stays as it is. Foods can be added loose, with
 * the food search. Saved with "Guardar en paciente", like the rest of the week.
 */

const PlannerMealEditor = (function() {
    const MAX_PER_MEAL = 10;
    const DEFAULT_GRAMS = 100;
    let day = null, meal = null, body = null, picking = null; // picking: { kind: 'line', index } | { kind: 'food' }

    const items = () => State.getMealItems(day, meal);
    const lookups = () => State.getLookups();
    const foodName = (id) => UI.escapeHtml(State.foodName(id) ?? 'alimento');
    const kcalOf = (ingredientId, grams) => Math.round(MealTotals.totalOf([{ kind: 'food', ingredientId, grams }], lookups()).calories);
    const recipeOf = (el) => State.getRecipe(el.recipeId);

    // Writes the meal's new list; false when the screen refuses it (e.g. a template is on screen)
    function commit(list) {
        if (!State.setMealItems(day, meal, list)) {
            UI.toastWarning('Esta semana no es de la paciente: volvé a elegirla para editar la comida');
            return false;
        }
        render();
        return true;
    }

    function lineRows(element, index, recipe) {
        return MealLines.linesOf(element, recipe).map((line, k) => `
            <tr>
                <td>${foodName(line.ingredientId)}</td>
                <td><input type="number" class="form-input planner-meal-editor__grams" min="1" max="${MealLines.MAX_GRAMS}" step="1"
                    value="${Number(line.grams) || ''}" data-line-grams="${index}:${k}" aria-label="Gramos de ${foodName(line.ingredientId)}"> g</td>
                <td class="planner-meal-editor__kcal">${UI.formatCalories(kcalOf(line.ingredientId, line.grams))}</td>
                <td><button type="button" class="btn btn--secondary btn--sm" data-remove-line="${index}:${k}" aria-label="Quitar ${foodName(line.ingredientId)}">×</button></td>
            </tr>`).join('');
    }

    function elementHtml(element, index) {
        if (element.kind === 'food') {
            return `
                <div class="planner-meal-editor__item">
                    <strong>${foodName(element.ingredientId)}</strong>
                    <input type="number" class="form-input planner-meal-editor__grams" min="1" max="${MealLines.MAX_GRAMS}" value="${Number(element.grams) || ''}"
                        data-food-grams="${index}" aria-label="Gramos"> g
                    <span class="planner-meal-editor__kcal">${UI.formatCalories(kcalOf(element.ingredientId, element.grams))}</span>
                    <button type="button" class="btn btn--secondary btn--sm" data-remove-el="${index}">Quitar</button>
                </div>`;
        }
        const recipe = recipeOf(element);
        const name = UI.escapeHtml(recipe?.name ?? State.recipeName(element.recipeId) ?? 'receta');
        const own = Array.isArray(element.customLines) ? '<span class="badge">ingredientes propios de esta comida</span>' : '';
        const missing = recipe ? '' : '<p class="text-muted">La receta ya no está en el catálogo: sus ingredientes no se pueden cambiar acá.</p>';
        const lines = recipe || Array.isArray(element.customLines) ? `
            <table class="planner-meal-editor__lines"><tbody>${lineRows(element, index, recipe)}</tbody></table>
            <button type="button" class="btn btn--secondary btn--sm" data-add-line="${index}" ${recipe ? '' : 'disabled'}>+ Agregar ingrediente</button>` : '';
        return `
            <div class="planner-meal-editor__item">
                <strong>Receta: ${name}</strong> ${own}
                ${missing}${lines}
                <div class="planner-meal-editor__actions">
                    ${Array.isArray(element.customLines) ? `<button type="button" class="btn btn--secondary btn--sm" data-restore="${index}">Volver a los ingredientes de la receta</button>` : ''}
                    <button type="button" class="btn btn--secondary btn--sm" data-change-recipe="${index}">Cambiar receta</button>
                    <button type="button" class="btn btn--secondary btn--sm" data-remove-el="${index}">Quitar receta</button>
                </div>
            </div>`;
    }

    function render() {
        if (!body) return;
        const list = items();
        const total = Math.round(MealTotals.totalOf(list, lookups()).calories);
        body.innerHTML = `
            <p class="planner-meal-editor__total">Total de la comida: <strong>${UI.formatCalories(total)}</strong></p>
            ${list.length ? list.map(elementHtml).join('') : '<p class="text-muted">La comida está vacía.</p>'}
            <div class="planner-meal-editor__actions">
                <button type="button" class="btn btn--primary btn--sm" data-add-recipe="1" ${list.length >= MAX_PER_MEAL ? 'disabled' : ''}>+ Agregar receta</button>
                <button type="button" class="btn btn--secondary btn--sm" data-add-food="1" ${list.length >= MAX_PER_MEAL ? 'disabled' : ''}>+ Agregar alimento suelto</button>
            </div>
            <div id="planner-meal-editor-picker" class="planner-meal-editor__picker" hidden></div>`;
        if (picking) showPicker();
    }

    // The food search: adds an ingredient to one recipe of the meal, or a loose food
    function showPicker() {
        const box = document.getElementById('planner-meal-editor-picker');
        if (!box) return;
        box.hidden = false;
        RecipeFoodPicker.mount(box, { add: onPicked, inRecipe: () => new Set() });
    }

    function onPicked(food) {
        State.cacheIngredient(food); // a food outside this week and the loaded catalog must still have its name and values (R98-02)
        const list = items();
        if (picking?.kind === 'line') {
            const element = list[picking.index];
            const recipe = recipeOf(element);
            try {
                const next = MealLines.addLine(element, recipe, food.id, DEFAULT_GRAMS);
                commit(list.map((el, k) => (k === picking.index ? next : el)));
            } catch (error) {
                UI.toastWarning(error.message);
            }
            return;
        }
        if (list.length >= MAX_PER_MEAL) { UI.toastWarning(`Una comida tiene como máximo ${MAX_PER_MEAL} elementos`); return; }
        commit([...list, { kind: 'food', ingredientId: food.id, grams: DEFAULT_GRAMS }]);
    }

    // Changes a grams value; invalid values go back to the saved ones
    function changeGrams(input) {
        const list = items();
        const grams = input.value;
        if (!MealLines.checkGrams(grams)) { UI.toastWarning(`Los gramos tienen que estar entre 1 y ${MealLines.MAX_GRAMS}`); render(); return; }
        if (input.dataset.foodGrams !== undefined) {
            const index = Number(input.dataset.foodGrams);
            commit(list.map((el, k) => (k === index ? { ...el, grams: Number(grams) } : el)));
            return;
        }
        const [index, k] = input.dataset.lineGrams.split(':').map(Number);
        const element = list[index];
        commit(list.map((el, n) => (n === index ? MealLines.changeLine(element, recipeOf(element), k, Number(grams)) : el)));
    }

    // Adds one element to the meal and shows the editor again with it
    function addElement(element) {
        if (items().length >= MAX_PER_MEAL) { UI.toastWarning(`Una comida tiene como máximo ${MAX_PER_MEAL} elementos`); open(day, meal); return; }
        if (!State.setMealItems(day, meal, [...items(), element])) { UI.toastWarning('Esta semana no es de la paciente: volvé a elegirla para editar la comida'); return; }
        open(day, meal);
    }

    function onClick(event) {
        const t = event.target;
        const at = (attr) => t.closest(`[${attr}]`);
        if (at('data-add-food')) { picking = { kind: 'food' }; render(); return; }
        // The recipe search adds a recipe or a loose food to this meal (not a replacement): it shows the editor again after
        if (at('data-add-recipe')) {
            UI.closeModal();
            RecipePicker.open(day, meal, {
                onChoose: (recipeId) => addElement({ kind: 'recipe', recipeId, ingredientId: null, grams: null, customLines: null }),
                onFood: (food) => { State.cacheIngredient(food); addElement({ kind: 'food', ingredientId: food.id, grams: DEFAULT_GRAMS, recipeId: null, customLines: null }); }
            });
            return;
        }
        if (at('data-add-line')) { picking = { kind: 'line', index: Number(at('data-add-line').dataset.addLine) }; render(); return; }
        const change = at('data-change-recipe');
        if (change) {
            // Only this recipe is replaced: the picker hands back the new one (R98-01)
            const i = Number(change.dataset.changeRecipe);
            UI.closeModal();
            RecipePicker.open(day, meal, (recipeId) => commit(items().map((el, k) => (k === i ? MealLines.replaceRecipe(el, recipeId) : el))));
            return;
        }
        const remove = at('data-remove-el');
        if (remove) { commit(items().filter((_, k) => k !== Number(remove.dataset.removeEl))); return; }
        const restore = at('data-restore');
        if (restore) { const i = Number(restore.dataset.restore); commit(items().map((el, k) => (k === i ? MealLines.restore(el) : el))); return; }
        const line = at('data-remove-line');
        if (line) {
            const [i, k] = line.dataset.removeLine.split(':').map(Number);
            const element = items()[i];
            commit(items().map((el, n) => (n === i ? MealLines.removeLine(element, recipeOf(element), k) : el)));
        }
    }

    function open(dayKey, mealKey) {
        if (State.getWeekSource() !== 'patient') {
            UI.toastWarning('Para editar la comida, elegí a la paciente y esperá a que cargue su semana');
            return;
        }
        day = dayKey; meal = mealKey; picking = null;
        UI.openModal({
            title: `${State.MEAL_LABELS[mealKey]} · ${UI.label('day', dayKey)}`,
            content: '<div id="planner-meal-editor"></div>',
            size: 'large',
            hideFooter: true,
            onOpen: () => {
                body = document.getElementById('planner-meal-editor');
                body.addEventListener('click', onClick);
                body.addEventListener('change', (e) => { if (e.target.matches('input[type=number]')) changeGrams(e.target); });
                render();
            }
        });
    }

    return { open };
})();
