// Revisión de #98 (R98-01, R98-02, R98-03): el editor de la comida con la pantalla simulada. Carga los módulos reales
// (planner-format, planner, meal-totals, meal-lines, planner-meal-editor) y simula los clics y el buscador.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIR = path.join(__dirname, '..', '..', 'frontend', 'public', 'js');
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const MEAL_TYPES = ['breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'snack', 'dinner'];
const plano = (x) => JSON.parse(JSON.stringify(x));

function setup() {
    const ui = { warnings: [], openConfig: null };
    const recipes = new Map([
        ['r1', { id: 'r1', name: 'Ensalada', ingredients: [{ ingredientId: 'pollo', ingredientName: 'Pollo', grams: 100 }] }],
        ['r2', { id: 'r2', name: 'Sopa', ingredients: [{ ingredientId: 'lechuga', ingredientName: 'Lechuga', grams: 80 }] }],
        ['r3', { id: 'r3', name: 'Tarta', ingredients: [{ ingredientId: 'pollo', ingredientName: 'Pollo', grams: 50 }] }]
    ]);
    const foods = new Map([
        ['pollo', { id: 'pollo', name: 'Pollo', kcalPer100g: 165 }],
        ['lechuga', { id: 'lechuga', name: 'Lechuga', kcalPer100g: 15 }]
    ]);
    const handlers = {};
    const body = { innerHTML: '', addEventListener: (e, f) => { handlers[e] = f; } };
    const elements = { 'planner-meal-editor': body, 'planner-meal-editor-picker': { hidden: true, innerHTML: '' } };
    const pick = { picker: null, recipe: null };
    const State = {
        DAYS, VALID_MEAL_TYPES: MEAL_TYPES, emit() {}, _today: () => '2026-11-05', _onLoad() {},
        _data: { dietTemplates: [], ingredients: [] },
        _find: (list, id) => (list === 'ingredients' ? State._data.ingredients.find(x => x.id === id) || null : null),
        _put(list, item) { State._data[list].push(item); return item; },
        async _api() { return {}; },
        getRecipe: (id) => recipes.get(id) || null,
        getIngredient: (id) => foods.get(id) || State._data.ingredients.find(x => x.id === id) || null,
        cacheIngredient: (food) => { if (food?.id && !State.getIngredient(food.id)) State._data.ingredients.push(food); },
        recipeName: (id) => recipes.get(id)?.name,
        MEAL_LABELS: { lunch: 'Almuerzo' },
    };
    const UI = {
        openModal(config) { ui.openConfig = config; config.onOpen && config.onOpen(); },
        closeModal() {}, toastWarning(m) { ui.warnings.push(m); }, toastError() {}, toastInfo() {}, toastSuccess() {},
        label: (g, v) => v, formatCalories: (k) => `${Math.round(k)} kcal`, formatNumber: (n) => String(n),
        escapeHtml: (s) => String(s == null ? '' : s)
    };
    const RecipeFoodPicker = { mount(el, opts) { pick.food = opts; } };
    const RecipePicker = { open(day, meal, onChoose) { pick.recipe = onChoose || null; } };
    const context = {
        State, UI, RecipeFoodPicker, RecipePicker, console, Date, setTimeout, clearTimeout, window: { addEventListener() {} },
        document: { addEventListener() {}, getElementById: (id) => elements[id] || null }
    };
    vm.createContext(context);
    for (const f of ['state/planner.js', 'state/meal-totals.js', 'state/meal-lines.js', 'planner-meal-editor.js']) {
        vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), context, { filename: f });
    }
    const Editor = vm.runInContext('PlannerMealEditor', context);
    const MealTotals = vm.runInContext('MealTotals', context);
    // Semana de Ana con la comida: receta 1 (con ingredientes propios), receta 2 y un alimento suelto
    State.setWeekPlan({ monday: { lunch: 'r1' } }, 'pac-A', null, {
        items: [
            { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: 'r1', customLines: [{ ingredientId: 'pollo', grams: 120 }] },
            { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: 'r2', customLines: null },
            { day: 'monday', mealType: 'lunch', kind: 'food', ingredientId: 'pollo', grams: 60, customLines: null }
        ], foods: {}, recipes: {}
    });
    return { State, Editor, MealTotals, ui, body, handlers, pick };
}

// Un clic sobre un elemento con ese atributo, como lo ve el editor (event.target.closest)
const clickOn = (handlers, attr, dataset) => handlers.click({
    target: { closest: (sel) => (sel === `[${attr}]` ? { dataset } : null) }
});

test('R98-01: «Cambiar receta» de la segunda receta reemplaza esa receta, no la primera', () => {
    const { State, Editor, handlers, pick } = setup();
    Editor.open('monday', 'lunch');
    // Clic en «Cambiar receta» de la receta 2 (elemento índice 1)
    clickOn(handlers, 'data-change-recipe', { changeRecipe: '1' });
    assert.equal(typeof pick.recipe, 'function', 'el selector recibe quién se reemplaza');
    pick.recipe('r3');
    const items = plano(State.getMealItems('monday', 'lunch'));
    assert.deepEqual(items.map(i => [i.kind, i.recipeId || i.ingredientId]), [['recipe', 'r1'], ['recipe', 'r3'], ['food', 'pollo']],
        'la primera receta y el alimento quedan; la segunda pasa a ser r3');
    assert.equal(items[0].customLines[0].grams, 120, 'la primera conserva sus ingredientes propios');
    assert.equal(items[1].customLines, null, 'la nueva receta usa sus ingredientes del catálogo');
});

test('R98-02: un alimento del buscador que no estaba cargado queda con nombre y kcal', () => {
    const { State, Editor, MealTotals, handlers, pick } = setup();
    Editor.open('monday', 'lunch');
    // «+ Agregar ingrediente» de la receta 1, y el buscador devuelve un alimento que no está en la semana ni en el catálogo cargado
    clickOn(handlers, 'data-add-line', { addLine: '0' });
    const food = { id: 'manzana-usda', name: 'Manzana (USDA)', kcalPer100g: 52, proteinPer100g: 0.3, carbsPer100g: 14, fatPer100g: 0.2 };
    assert.equal(State.getIngredient('manzana-usda'), null, 'antes de agregarlo no se conoce');
    pick.food.add(food);
    assert.ok(State.getIngredient('manzana-usda'), 'el alimento queda en la copia de la pantalla');
    assert.equal(State.foodName('manzana-usda'), 'Manzana (USDA)');
    const items = State.getMealItems('monday', 'lunch');
    const manzana = MealTotals.totalOf([{ kind: 'food', ingredientId: 'manzana-usda', grams: 100 }], State.getLookups());
    assert.ok(manzana.calories > 0, 'suma kcal: 52 kcal por 100 g');
    assert.ok(items.some(i => Array.isArray(i.customLines) && i.customLines.some(l => l.ingredientId === 'manzana-usda')));
});

test('R98-03: una semana solo con alimentos sueltos cuenta como comidas para guardar', () => {
    const { State } = setup();
    // Quitar las recetas: queda solo el alimento
    State.setMealItems('monday', 'lunch', [{ kind: 'food', ingredientId: 'pollo', grams: 60 }]);
    assert.equal(State.getWeekPlan().monday.lunch, null, 'el espejo de recetas queda vacío');
    assert.equal(State.hasMeals(), true, 'pero la semana tiene una comida con alimentos');
});

test('R98-03: una semana sin nada (ni recetas ni alimentos) no cuenta como comidas', () => {
    const { State } = setup();
    State.setMealItems('monday', 'lunch', []);
    assert.equal(State.hasMeals(), false);
});
