/**
 * planner.js - Weekly planner grid: meal slots, daily calories, clearing the week.
 * Templates, patient and recipe picker live in planner-templates.js,
 * planner-patient.js and planner-recipe-picker.js.
 */

const Planner = (function() {
    let weekGrid, dailyTarget, weeklyAvg;

    // Constants
    const DAYS = State.DAYS;
    const DAY_LABELS = State.DAY_LABELS;
    const MEAL_TYPES = State.VALID_MEAL_TYPES;
    const MEAL_LABELS = State.MEAL_LABELS;

    /**
     * Initialize planner module
     */
    function init() {
        weekGrid = document.getElementById('week-grid');
        dailyTarget = document.getElementById('daily-target');
        weeklyAvg = document.getElementById('weekly-avg');

        PlannerTemplates.init();
        PlannerPatient.init();
        PlannerActivityGrid.bind(weekGrid);
        // After login: the list needs a session
        Auth.ready.then(() => PlannerEnergy.load()).catch(() => UI.toastError('No se pudieron cargar las actividades'));
        bindEvents();
        subscribeToState();
        renderWeekPlan();
        updateDietDisplay();

    }

    /**
     * Bind events using delegation
     */
    function bindEvents() {
        // Daily target with validation
        dailyTarget?.addEventListener('change', (e) => {
            const target = Math.max(500, Math.min(10000, parseInt(e.target.value) || 2000));
            e.target.value = target;
            State.updateDietProfile({ dailyTarget: target, planDailyTarget: target });
            // Manual calories: no template applies any more
            PlannerTemplates.clearSelection();
            PlannerTemplates.updateDietInfo();
        });

        // Clear week (only current template)
        document.getElementById('btn-clear-week')?.addEventListener('click', () => {
            const template = State.getDietTemplate(PlannerTemplates.getSelectedId());
            const templateName = template ? template.name : 'current';
            const activity = State.getMode() === 'activity';
            UI.confirmDanger(
                `¿Vaciar ${activity ? 'la actividad' : 'las comidas'} de la semana de "${templateName}"?`,
                () => {
                    if (activity) State.clearActivityPlan(); else State.clearWeekPlan();
                    UI.toastSuccess('Semana vaciada: ' + templateName);
                },
                'Vaciar semana'
            );
        });

        // Comidas | Actividad: the same grid, other content
        document.getElementById('planner-mode')?.addEventListener('click', (e) => {
            const button = e.target.closest('[data-mode]');
            if (button) State.setMode(button.dataset.mode);
        });

        // Event delegation for meal slots
        weekGrid?.addEventListener('click', handleGridClick);
        weekGrid?.addEventListener('change', handleGridChange);
    }

    /**
     * Handle grid click events (delegation)
     */
    function handleGridClick(e) {
        if (State.getMode() === 'activity') return; // planner-activity-grid.js
        const slot = e.target.closest('.meal-slot');
        const removeBtn = e.target.closest('.meal-slot__remove');
        const dayCard = e.target.closest('.day-card');

        if (removeBtn) {
            e.stopPropagation();
            const { day, meal } = removeBtn.dataset;
            State.removeMeal(day, meal);
            return;
        }

        if (slot) {
            const { day, meal } = slot.dataset;
            // With a patient every meal opens its editor, empty or not (recipes and loose foods). Without one the week on
            // screen is a template: the click chooses its recipe, which saves the template (as before 3b-2b)
            if (State.getWeekSource() === 'patient') PlannerMealEditor.open(day, meal);
            else RecipePicker.open(day, meal);
            return;
        }
    }

    /**
     * Handle grid change events (delegation)
     */
    function handleGridChange(e) {
        // Future: handle inline quantity edits
    }

    /**
     * Subscribe to state changes
     */
    function subscribeToState() {
        State.subscribe('weekPlan:updated', () => { renderWeekPlan(); updateMealSlotCalories(); });
        State.subscribe('template:changed', renderWeekPlan);
        State.subscribe('dietProfile:updated', () => { updateDietDisplay(); updateMealSlotCalories(); });
        State.subscribe('recipes:updated', renderWeekPlan);
        State.subscribe('plannerSuggestions:updated', renderWeekPlan);
        // Activity mode: its items, the patient (weight) and the MET table change the cards
        const activityOnly = () => { if (State.getMode() === 'activity') renderWeekPlan(); };
        State.subscribe('activityPlan:updated', activityOnly);
        State.subscribe('activities:loaded', activityOnly);
        State.subscribe('plannerPatient:changed', activityOnly);
        State.subscribe('plannerMode:changed', renderWeekPlan);
    }

    /**
     * Update only the calories display (partial update)
     */
    function updateMealSlotCalories() {
        if (!weekGrid || State.getMode() === 'activity') return;

        const target = State.getDietProfile().dailyTarget;
        const today = getTodayIndex();

        DAYS.forEach((day, index) => {
            const dayCard = weekGrid.querySelector(`[data-day="${day}"]`);
            if (!dayCard) return;

            const calories = State.getDailyCalories(day);
            const calDisplay = dayCard.querySelector('.day-card__calories');
            if (calDisplay) {
                calDisplay.classList.toggle('day-card__calories-over', calories > target);
                calDisplay.innerHTML = `
                    ${UI.formatCalories(calories)}
                    <span class="day-card__calories-value">/ ${UI.formatNumber(target)}</span>
                `;
            }
        });

        updateWeeklyAverage();
    }

    /**
     * Get today's index (0 = Monday)
     */
    function getTodayIndex() {
        const today = new Date().getDay();
        return today === 0 ? 6 : today - 1;
    }

    /**
     * Render the weekly plan grid
     */
    function renderWeekPlan() {
        if (!weekGrid) return;

        const today = getTodayIndex();
        const activity = State.getMode() === 'activity';
        weekGrid.classList.toggle('week-grid--activity', activity);
        document.querySelectorAll('#planner-mode [data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === State.getMode()));
        if (activity) {
            weekGrid.innerHTML = PlannerActivityGrid.html(DAYS, DAY_LABELS, today);
            return;
        }
        const target = State.getDietProfile().dailyTarget;

        weekGrid.innerHTML = DAYS.map((day, index) => {
            const isToday = index === today;
            // The day can be saved as a template when it has any element (a recipe or a loose food)
            const hasElements = State.VALID_MEAL_TYPES.some(m => State.getMealItems(day, m).length);
            const dayCalories = State.getDailyCalories(day);
            const isOver = dayCalories > target;

            return `
                <div class="day-card" data-day="${day}">
                    <div class="day-card__header ${isToday ? 'day-card__header--today' : ''}">
                        ${DAY_LABELS[day]}${isToday ? ' (Hoy)' : ''}
                        ${hasElements ? `<button class="day-card__save" type="button" data-save-day="${day}" title="Guardar este día como plantilla"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M17 21v-8H7v8M7 3v5h8"/></svg></button>` : ''}
                    </div>
                    <div class="day-card__content">
                        <div class="day-card__calories ${isOver ? 'day-card__calories-over' : ''}">
                            ${UI.formatCalories(dayCalories)}
                            <span class="day-card__calories-value">/ ${UI.formatNumber(target)}</span>
                        </div>
                        ${MEAL_TYPES.map(type => renderMealSlot(day, type, State.getMealItems(day, type))).join('')}
                    </div>
                </div>
            `;
        }).join('');

        updateWeeklyAverage();
    }

    /**
     * One meal of the grid. A meal with one element looks as before; with more, the first element, "+ N más · X kcal"
     * and the meal's kcal. The full list is shown when the meal is opened (3b-2b).
     */
    function renderMealSlot(day, mealType, items) {
        const list = items || [];
        const label = `<div class="meal-slot__label">${MEAL_LABELS[mealType]}</div>`;
        if (!list.length) {
            return `<div class="meal-slot" data-day="${day}" data-meal="${mealType}">${label}<div class="meal-slot__empty">+ Agregar comida</div></div>`;
        }
        const first = list[0];
        const lookups = State.getLookups();
        const summary = MealTotals.summary(list, lookups, itemName);
        // Warnings for the selected patient (allergens, conditions), from the sidebar's suggestions
        const warnings = first.kind === 'recipe' ? warningsHtml(first.recipeId) : '';
        const totals = MealTotals.totalOf(list, lookups);
        const more = summary.more
            ? `<span class="meal-slot__more">+ ${summary.more} más · ${UI.formatCalories(summary.kcal)}</span>` : '';
        const macros = summary.more ? '' : `
            <div class="meal-slot__nutrition">
                <span class="meal-slot__kcal">${Math.round(totals.calories)} kcal</span>
                <span class="meal-slot__macros">P:${Math.round(totals.protein)}g C:${Math.round(totals.carbs)}g G:${Math.round(totals.fat)}g</span>
            </div>`;
        return `
            <div class="meal-slot meal-slot--filled" data-day="${day}" data-meal="${mealType}">
                ${label}
                <div class="meal-slot__content">
                    ${summary.first} ${warnings}
                    <button class="meal-slot__remove" data-day="${day}" data-meal="${mealType}" title="Quitar">×</button>
                </div>
                ${more}${macros}
            </div>
        `;
    }

    // The name of one element, ready for HTML
    function itemName(item) {
        if (item.kind === 'food') {
            const name = State.foodName(item.ingredientId) ?? item.ingredientName ?? 'alimento';
            return UI.escapeHtml(`${name}${item.grams != null ? ` ${item.grams} g` : ''}`);
        }
        return UI.recipeName(State.recipeName(item.recipeId) ?? item.recipeName ?? '');
    }

    function warningsHtml(recipeId) {
        const warnings = PlannerSidebar.warningsFor(recipeId);
        const allergenWarning = warnings.length
            ? `<span class="allergen-warning" title="${UI.escapeHtml(warnings.join(' · '))}">⚠</span>` : '';
        const swaps = PlannerSidebar.swapsFor(recipeId);
        const swapMark = swaps.length
            ? `<span class="swap-mark" title="${UI.escapeHtml('Para este paciente: ' + swaps.map(PlannerSidebar.swapText).join(' · ') + '. Los nutrientes son los de la receta original.')}">↺</span>` : '';
        return `${allergenWarning}${swapMark}`;
    }

    /**
     * Update weekly average display
     */
    function updateWeeklyAverage() {
        const avg = State.getWeeklyAverage();
        if (weeklyAvg) {
            weeklyAvg.textContent = UI.formatNumber(avg);
        }
    }

    /**
     * Update diet display
     */
    function updateDietDisplay() {
        PlannerTemplates.updateDietInfo();
        updateMealSlotCalories();
    }

    return { init };
})();

document.addEventListener('DOMContentLoaded', () => Planner.init());
