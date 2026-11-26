// Loads the printed-document scripts of the frontend into one vm context, with the screen's state and UI stubbed.
// Shared by the print tests (print-cycle.test.js); not a test file itself.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS = path.join(__dirname, '../../frontend/public/js');
const FILES = ['state/meal-totals.js', 'shopping-list.js', 'print-core.js', 'print-recipe.js', 'print-shopping.js',
    'print-plan.js', 'print-cycle.js'];

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const MEALS = ['breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'snack', 'dinner'];

// catalog: { ingredients: [...], recipes: [...] }; server: async (method, url) => value
function loadPrint({ catalog = { ingredients: [], recipes: [] }, server = async () => [], cycleWeeks = 4 } = {}) {
    const find = (list, id) => catalog[list].find(x => x.id === id) || null;
    const State = {
        DAYS, VALID_MEAL_TYPES: MEALS,
        getIngredient: (id) => find('ingredients', id),
        getIngredients: () => catalog.ingredients,
        getRecipe: (id) => find('recipes', id),
        getRecipes: () => catalog.recipes,
        getAllergies: () => [],
        labels: {},
        getMealItems: () => [],
        getWeekPlan: () => ({}),
        getWeekNumber: () => 1,
        hasUnsavedWeek: () => false,
        getPatient: () => null,
        loadCycle: async () => ({ weeks: cycleWeeks }),
        calculateRecipeNutrition: (recipe) => vm.runInContext('MealTotals', sandbox).totalOf(
            [{ kind: 'recipe', recipeId: recipe.id, customLines: null }],
            { food: (id) => find('ingredients', id), recipe: (id) => find('recipes', id) }),
        _api: async (method, url) => server(method, url)
    };
    const UI = {
        escapeHtml: (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'),
        formatNumber: (n) => String(Math.round(Number(n) || 0)),
        formatDecimal: (n, d = 1) => (Number(n) || 0).toFixed(d),
        formatCalories: (k) => `${Math.round(Number(k) || 0)} kcal`,
        formatDate: () => '06/11/2026',
        label: (kind, value) => value
    };
    const Print = {
        page: ({ title, subtitle, body }) => `<article><h1>${title}</h1><p>${subtitle || ''}</p>${body}</article>`,
        fileTitle: (name) => name,
        recipeName: (name) => name,
        foodName: (name) => name,
        table: (cols, rows, cls) => `<table class="${cls}">${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`,
        esc: (v) => String(v ?? '')
    };
    // In the browser window is the global object: the scripts' window.X are globals too
    const sandbox = { State, UI, Print, PrintBranding: { accent: () => '#000', header: () => '' },
        Auth: { current: () => null }, CivilDate: { today: () => new Date('2026-11-06') }, console };
    sandbox.window = sandbox;
    const context = vm.createContext(sandbox);
    for (const file of FILES.filter(f => fs.existsSync(path.join(JS, f)))) vm.runInContext(fs.readFileSync(path.join(JS, file), 'utf8'), context, { filename: file });
    return { context, run: (code) => vm.runInContext(code, context) };
}

module.exports = { loadPrint, DAYS, MEALS };
