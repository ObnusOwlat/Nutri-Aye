/**
 * planner-recipe-picker.js - Modal to choose what goes into a meal slot: a recipe (with a warning about the selected
 * patient's allergens) or a loose food from the food search. Searches ignore accents ("limon" finds "limón").
 */

const RecipePicker = (function() {
    const DEFAULT_GRAMS = 100;
    const MAX_PER_MEAL = 10;
    const plain = (text) => String(text || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

    // Allergens of the selected patient in a recipe: the server's check (ingredient
    // names vs. allergy groups); falls back to the local name match while it loads
    function allergensOf(recipeId) {
        const found = PlannerSidebar.warningsFor(recipeId).filter(t => t.startsWith('Contiene '));
        if (PlannerSidebar.getSuggestions()) return { hasAllergens: found.length > 0, allergens: found.map(t => t.slice('Contiene '.length)) };
        return State.checkRecipeAllergens(recipeId, PlannerPatient.getSelectedId());
    }

    // The default for a loose food: add it to the meal (only for the patient's week)
    function addFood(day, mealType, food) {
        State.cacheIngredient(food); // a food outside the loaded catalog must still have its name and values (R98-02)
        const list = State.getMealItems(day, mealType);
        if (list.length >= MAX_PER_MEAL) { UI.toastWarning(`Una comida tiene como máximo ${MAX_PER_MEAL} elementos`); return; }
        if (!State.setMealItems(day, mealType, [...list, { kind: 'food', ingredientId: food.id, grams: DEFAULT_GRAMS, recipeId: null, customLines: null }])) return;
        UI.closeModal();
        UI.toastSuccess(`${food.name} agregado`);
    }

    // options: a function (onChoose(recipeId), the editor's "Cambiar receta": replaces one recipe, no food search), or
    // { onChoose, onFood }. Without options a recipe is assigned to the grid and a food is added to the patient's meal
    let chooser = null;
    let foodChooser = null;
    function open(day, mealType, options = null) {
        const legacy = typeof options === 'function';
        const opts = legacy ? { onChoose: options } : (options || {});
        chooser = opts.onChoose || ((recipeId) => State.assignMeal(day, mealType, recipeId));
        const defaultFood = State.getWeekSource() === 'patient' ? (food) => addFood(day, mealType, food) : null;
        foodChooser = legacy ? null : (opts.onFood !== undefined ? opts.onFood : defaultFood);
        const recipes = State.getRecipes();

        if (recipes.length === 0 && !foodChooser) {
            UI.toastWarning('Primero creá recetas en la pestaña Recetas');
            return;
        }

        const content = `
            <p style="margin-bottom: 16px;">
                Elegí una receta para <strong>${State.MEAL_LABELS[mealType]}</strong>
                el <strong>${UI.label('day', day)}</strong>${foodChooser ? ' o un alimento suelto' : ''}:
                ${PlannerPatient.getSelectedId() ? `<br><small style="color:var(--color-text-light)">Las recetas con aviso de alérgenos pueden afectar al paciente</small>` : ''}
            </p>
            <div class="ingredient-select__search" style="margin-bottom: 16px;">
                <input type="text" id="picker-recipe-search" class="form-input"
                       placeholder="${foodChooser ? 'Buscar recetas o alimentos...' : 'Buscar recetas...'}" autocomplete="off">
            </div>
            <div class="ingredient-select__list" id="recipe-select-list">
                ${renderRecipeSelectList(recipes)}
            </div>
            ${foodChooser ? '<div id="picker-food-list" class="picker-food-list"></div>' : ''}
        `;

        UI.openModal({
            title: 'Elegir receta',
            content,
            hideFooter: true,
            size: 'medium',
            onOpen: () => {
                const searchInput = document.getElementById('picker-recipe-search');
                const listContainer = document.getElementById('recipe-select-list');
                let foodTimer = null;
                let foodSeq = 0;

                searchInput?.addEventListener('input', (e) => {
                    const query = plain(e.target.value);
                    listContainer.innerHTML = renderRecipeSelectList(recipes.filter(r => plain(r.name).includes(query)));
                    bindRecipeSelectEvents(day, mealType);
                    if (!foodChooser) return;
                    clearTimeout(foodTimer);
                    foodTimer = setTimeout(() => searchFoods(query, ++foodSeq), 250);
                });

                // The foods the search finds (the server ignores accents too); the last search wins
                async function searchFoods(query, seq) {
                    const box = document.getElementById('picker-food-list');
                    if (!box) return;
                    if (!query) { box.innerHTML = ''; return; }
                    const { foods } = await IngredientSearch.search({ query, limit: 8 });
                    if (seq !== foodSeq || !document.getElementById('picker-food-list')) return;
                    box.innerHTML = foods.length
                        ? `<h4 class="picker-food-list__title">Alimentos sueltos</h4>` + foods.map(f => `
                            <div class="ingredient-select__item picker-food-item" data-food-id="${UI.escapeHtml(f.id)}">
                                <div class="ingredient-select__item-info"><span class="ingredient-select__item-name">${UI.escapeHtml(f.name)}</span></div>
                                <div class="ingredient-select__item-nutrition"><span class="ingredient-select__item-kcal">${Math.round(f.kcalPer100g || 0)} kcal/100 g</span></div>
                            </div>`).join('')
                        : '';
                    box.querySelectorAll('.picker-food-item').forEach(item => item.addEventListener('click', () => {
                        const food = foods.find(f => f.id === item.dataset.foodId);
                        if (food) foodChooser(food);
                    }));
                }

                bindRecipeSelectEvents(day, mealType);
            }
        });
    }

    /**
     * Render recipe select list
     */
    function renderRecipeSelectList(recipes) {
        if (recipes.length === 0) {
            return '<p style="text-align: center; padding: 20px; color: var(--color-text-light);">No se encontraron recetas</p>';
        }

        return recipes.map(recipe => {
            // Check for allergens if patient is selected
            let allergenWarning = '';
            let hasAllergens = false;
            if (PlannerPatient.getSelectedId()) {
                const check = allergensOf(recipe.id);
                hasAllergens = check.hasAllergens;
                if (check.hasAllergens) {
                    allergenWarning = `<span class="allergen-badge" title="Contiene: ${UI.escapeHtml(check.allergens.join(', '))}">⚠ Alérgeno</span>`;
                }
            }

            const nutrition = recipe.nutrition || { calories: 0, protein: 0, carbs: 0, fat: 0 };

            return `
                <div class="ingredient-select__item ${hasAllergens ? 'has-allergen' : ''}" data-id="${recipe.id}">
                    <div class="ingredient-select__item-info">
                        <span class="category-badge category-badge--${recipe.category}">${UI.label('mealCategory', recipe.category)}</span>
                        <span class="ingredient-select__item-name">${UI.recipeName(recipe.name)}</span>
                        ${allergenWarning}
                    </div>
                    <div class="ingredient-select__item-nutrition">
                        <span class="ingredient-select__item-kcal">${Math.round(nutrition.calories)} kcal</span>
                        <span class="ingredient-select__item-macros">P:${Math.round(nutrition.protein)}g C:${Math.round(nutrition.carbs)}g G:${Math.round(nutrition.fat)}g</span>
                    </div>
                </div>
            `;
        }).join('');
    }

    /**
     * Bind recipe select events
     */
    function bindRecipeSelectEvents(day, mealType) {
        document.querySelectorAll('#recipe-select-list .ingredient-select__item').forEach(item => {
            item.addEventListener('click', () => {
                // Check allergens before adding
                if (PlannerPatient.getSelectedId()) {
                    const check = allergensOf(item.dataset.id);
                    if (check.hasAllergens) {
                        UI.confirm(
                            `Esta receta tiene alérgenos del paciente: ${check.allergens.join(', ')}. ¿Agregarla igual?`,
                            () => {
                                chooser(item.dataset.id);
                                UI.closeModal();
                                UI.toastWarning('Comida agregada con aviso de alérgenos');
                            }
                        );
                        return;
                    }
                }
                chooser(item.dataset.id);
                UI.closeModal();
                UI.toastSuccess('Comida agregada');
            });
        });
    }

    return { open };
})();
