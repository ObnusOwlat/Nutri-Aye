// Revisión de #100 (R100-01, R100-02, R100-03): plantillas en formato 2 en el panel lateral, al recargar, y el aviso
// de 2 MB solo cuando de verdad es el tamaño. Carga state/planner-format.js y state/planner.js en un contexto aislado.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIR = path.join(__dirname, '..', '..', 'frontend', 'public', 'js', 'state');
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const MEAL_TYPES = ['breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'snack', 'dinner'];
const plano = (x) => JSON.parse(JSON.stringify(x));
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

// Plantillas: t1 formato 1; t2 formato 2 con un alimento suelto y dos recetas; t3 con un alimento que solo está en la plantilla
const TEMPLATES = [
    { id: 't1', goal: 'maintenance', dailyTarget: 2000, activityPlan: null, weekPlan: { monday: { lunch: 'r1' } } },
    { id: 't2', goal: 'deficit', dailyTarget: 1500, activityPlan: null, weekPlan: { version: 2, days: {
        monday: {
            lunch: [{ kind: 'recipe', recipeId: 'r1', ingredientId: null, grams: null }, { kind: 'food', recipeId: null, ingredientId: 'manzana', grams: 150 }],
            dinner: [{ kind: 'recipe', recipeId: 'r2', ingredientId: null, grams: null }, { kind: 'recipe', recipeId: 'r3', ingredientId: null, grams: null }]
        } } } },
    { id: 't3', goal: 'maintenance', dailyTarget: 2000, activityPlan: null, weekPlan: { version: 2, days: {
        tuesday: { snack: [{ kind: 'food', recipeId: null, ingredientId: 'queso-usda', grams: 40 }] } } } }
];

function loadPlanner(calls, failFood = false) {
    const ingredients = [{ id: 'manzana', name: 'Manzana', kcalPer100g: 52 }];
    const State = {
        DAYS, VALID_MEAL_TYPES: MEAL_TYPES, emit() {}, _today: () => '2026-11-05', _onLoad() {},
        _data: { dietTemplates: TEMPLATES, ingredients }, _find: (list, id) => State._data[list].find(x => x.id === id) || null,
        _put() {},
        async _api(method, url, body) {
            calls.push({ method, url, body });
            if (method === 'GET' && url === '/api/ingredients/queso-usda') {
                if (failFood) throw Object.assign(new Error('sin conexión'), { status: 0 });
                return { id: 'queso-usda', name: 'Queso (USDA)', kcalPer100g: 300, proteinPer100g: 25 };
            }
            if (method === 'POST' && url === '/api/planner') return { id: `pl-${body.patientId}` };
            if (method === 'PUT') return { id: url.split('/').pop() };
            if (method === 'POST' && url.endsWith('/plans')) return { id: 'plan-1' };
            throw new Error(`ruta no prevista: ${method} ${url}`);
        },
        getIngredient: (id) => State._data.ingredients.find(x => x.id === id) || null,
        cacheIngredient: (food) => { if (food?.id && !State.getIngredient(food.id)) State._data.ingredients.push(food); },
        async addPatientPlan(patientId, data) { return State._api('POST', `/api/patients/${patientId}/plans`, data); }
    };
    const context = { State, console, Date, setTimeout, clearTimeout, window: { addEventListener() {} }, document: { addEventListener() {} } };
    vm.createContext(context);
    for (const f of ['planner-format.js', 'planner.js']) vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), context, { filename: f });
    return context.State;
}

const formato = () => {
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(DIR, 'planner-format.js'), 'utf8'), ctx);
    return vm.runInContext('PlannerFormat', ctx);
};

// --- R100-01: el panel lee las listas, no solo la primera receta

test('R100-01: una plantilla formato 2 se lee con todos sus elementos (alimentos y recetas, en orden)', () => {
    const F = formato();
    const els = plano(F.templateElements(TEMPLATES[1].weekPlan, DAYS, MEAL_TYPES));
    assert.deepEqual(els.map(e => [e.day, e.mealType, e.kind, e.recipeId || e.ingredientId]), [
        ['monday', 'lunch', 'recipe', 'r1'], ['monday', 'lunch', 'food', 'manzana'],
        ['monday', 'dinner', 'recipe', 'r2'], ['monday', 'dinner', 'recipe', 'r3']
    ]);
});

test('R100-01: una plantilla formato 1 se lee como una receta por comida', () => {
    const F = formato();
    const els = plano(F.templateElements(TEMPLATES[0].weekPlan, DAYS, MEAL_TYPES));
    assert.deepEqual(els.map(e => [e.day, e.mealType, e.kind, e.recipeId]), [['monday', 'lunch', 'recipe', 'r1']]);
});

test('R100-01: aplicar un día sin reemplazar llena solo las comidas vacías, con sus alimentos', () => {
    const F = formato();
    const els = F.templateElements(TEMPLATES[1].weekPlan, DAYS, MEAL_TYPES).filter(e => e.day === 'monday');
    // El almuerzo ya tiene algo; la cena está vacía
    const writes = plano(F.dayPlan(els, { lunch: [{ kind: 'recipe', recipeId: 'otra' }], dinner: [] }, MEAL_TYPES, false));
    assert.deepEqual(Object.keys(writes), ['dinner'], 'el almuerzo ocupado no se toca');
    assert.deepEqual(writes.dinner.map(e => e.kind), ['recipe', 'recipe']);
});

test('R100-01: reemplazar un día sobrescribe las comidas de la plantilla y deja las demás', () => {
    const F = formato();
    const els = F.templateElements(TEMPLATES[1].weekPlan, DAYS, MEAL_TYPES).filter(e => e.day === 'monday');
    const writes = plano(F.dayPlan(els, { lunch: [{ kind: 'recipe', recipeId: 'otra' }], dinner: [], snack: [{ kind: 'food', ingredientId: 'x' }] }, MEAL_TYPES, true));
    assert.deepEqual(writes.lunch.map(e => e.kind), ['recipe', 'food'], 'el alimento del almuerzo llega');
    assert.equal(writes.snack, undefined, 'la merienda que no está en la plantilla no se borra al reemplazar un día');
});

test('R100-01: reemplazar la semana vacía también las comidas que la plantilla no trae', () => {
    const F = formato();
    const els = F.templateElements(TEMPLATES[1].weekPlan, DAYS, MEAL_TYPES).filter(e => e.day === 'monday');
    const writes = plano(F.dayPlan(els, { snack: [{ kind: 'food', ingredientId: 'x' }] }, MEAL_TYPES, true, true));
    assert.deepEqual(writes.snack, [], 'la semana reemplazada vacía la comida que sobra');
});

test('R100-01: cambiar una semana formato 2 no pierde el alimento suelto (estado)', () => {
    const calls = [];
    const State = loadPlanner(calls);
    State.setCurrentTemplate('t1');
    // Lo que hace el panel con cada comida de la plantilla formato 2
    assert.equal(State.setMealItems('monday', 'lunch', [{ kind: 'recipe', recipeId: 'r1', customLines: null }, { kind: 'food', ingredientId: 'manzana', grams: 150 }]), true);
    assert.deepEqual(plano(State.getMealItems('monday', 'lunch')).map(i => i.kind), ['recipe', 'food']);
});

// --- R100-02: un alimento que solo está en una plantilla trae sus valores al abrirla

test('R100-02: al abrir una plantilla, un alimento que no está en el catálogo cargado trae sus valores', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    State.setCurrentTemplate('t3');
    await settle();
    assert.equal(State.getIngredient('queso-usda')?.kcalPer100g, 300, 'se pide al servidor y queda en la copia');
    assert.equal(State.foodName('queso-usda'), 'Queso (USDA)');
});

test('R100-02: si no se pueden pedir los valores, la plantilla se abre igual y no se rompe', async () => {
    const calls = [];
    const State = loadPlanner(calls, true);
    State.setCurrentTemplate('t3');
    await settle();
    assert.equal(State.getIngredient('queso-usda'), null);
    assert.equal(State.getMealItems('tuesday', 'snack').length, 1, 'el alimento sigue en la semana');
});

// --- R100-03: un 413 que no es de bytes muestra su propio motivo

test('R100-03: un 413 por topes de elementos (no por bytes) muestra el motivo del servidor', () => {
    const F = formato();
    const porTope = Object.assign(new Error('Una comida tiene más de 10 elementos'), { status: 413 });
    assert.equal(F.isBodyTooLarge(porTope), false);
    assert.equal(F.isBodyTooLarge(Object.assign(new Error('La solicitud no puede pasar de 2 MB'), { status: 413 })), true);
    assert.equal(F.isBodyTooLarge(Object.assign(new Error('La solicitud es demasiado grande'), { status: 413 })), true);
    assert.equal(F.isBodyTooLarge(Object.assign(new Error('otra cosa'), { status: 400 })), false);
});

test('R100-03: guardar en paciente con un 413 por topes muestra el motivo del servidor, no los 2 MB', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    State.setWeekPlan({ monday: { lunch: 'r1' } }, 'pac-A', null, null);
    const original = State._api;
    State._api = async (method, url, body) => {
        if (method === 'PUT' && url.startsWith('/api/planner/')) throw Object.assign(new Error('Una comida tiene más de 10 elementos'), { status: 413 });
        return original(method, url, body);
    };
    await assert.rejects(State.savePlannerToPatient('pac-A', { monday: { lunch: 'r1' } }, 2000), /más de 10 elementos/);
});

test('R100-03: una semana que pasa de 2 MB no pide el planner: no crea nada en el servidor antes de medir', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    State.setWeekPlan({ monday: { lunch: 'r1' } }, 'pac-NUEVA', null, {
        items: [{ day: 'monday', mealType: 'lunch', kind: 'food', ingredientId: 'x'.repeat(2.2 * 1024 * 1024), grams: 10 }], foods: {}, recipes: {}
    });
    await assert.rejects(State.savePlannerToPatient('pac-NUEVA', { monday: { lunch: 'r1' } }, 2000), /2 MB/);
    assert.equal(calls.filter(c => c.method === 'POST' && c.url === '/api/planner').length, 0, 'no se crea el planner antes de medir');
});
