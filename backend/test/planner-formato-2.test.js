// 3b-2b, lo que falta: plantillas en formato 2 (listas por comida) y el aviso del límite de 2 MB de la semana.
// Carga state/planner-format.js y state/planner.js en un contexto aislado con un State simulado.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIR = path.join(__dirname, '..', '..', 'frontend', 'public', 'js', 'state');
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const MEAL_TYPES = ['breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'snack', 'dinner'];
const TEMPLATES = [
    { id: 't1', goal: 'maintenance', dailyTarget: 2000, weekPlan: { monday: { lunch: 'r1' } }, activityPlan: null },
    { id: 't2', goal: 'deficit', dailyTarget: 1500, activityPlan: null, weekPlan: { version: 2, days: {
        monday: {
            lunch: [{ kind: 'recipe', recipeId: 'r1', ingredientId: null, grams: null }, { kind: 'food', recipeId: null, ingredientId: 'manzana', grams: 150 }],
            dinner: [{ kind: 'recipe', recipeId: 'r2', ingredientId: null, grams: null }]
        } } } }
];
const plano = (x) => JSON.parse(JSON.stringify(x));

function loadPlanner(calls) {
    const State = {
        DAYS, VALID_MEAL_TYPES: MEAL_TYPES, emit() {}, _today: () => '2026-11-05', _onLoad() {},
        _data: { dietTemplates: TEMPLATES, ingredients: [{ id: 'manzana', name: 'Manzana', kcalPer100g: 52 }] },
        _find: (list, id) => State._data[list].find(x => x.id === id) || null,
        _put() {},
        getIngredient: (id) => State._data.ingredients.find(x => x.id === id) || null,
        cacheIngredient: (food) => { if (food?.id && !State.getIngredient(food.id)) State._data.ingredients.push(food); },
        async _api(method, url, body) {
            calls.push({ method, url, body });
            if (method === 'POST' && url === '/api/planner') return { id: 'pl-A' };
            if (method === 'PUT') return { id: 'x' };
            if (method === 'POST' && url.endsWith('/plans')) return { id: 'plan-1' };
            throw new Error(`ruta no prevista: ${method} ${url}`);
        },
        async addPatientPlan(patientId, data) { return State._api('POST', `/api/patients/${patientId}/plans`, data); }
    };
    const context = { State, console, Date, TextEncoder, setTimeout, clearTimeout, window: { addEventListener() {} }, document: { addEventListener() {} } };
    vm.createContext(context);
    for (const f of ['planner-format.js', 'planner.js']) vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), context, { filename: f });
    return context.State;
}

const PF = () => {
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(DIR, 'planner-format.js'), 'utf8'), ctx);
    return vm.runInContext('PlannerFormat', ctx);
};

test('una plantilla en formato 1 se lee igual que antes: una receta por comida, sin listas', () => {
    const F = PF();
    const read = F.readTemplateWeek({ monday: { lunch: 'r1' } }, DAYS, MEAL_TYPES);
    assert.deepEqual(plano(read.week), { monday: { lunch: 'r1' } });
    assert.equal(read.items, null);
});

test('una plantilla en formato 2 conserva sus alimentos y sus recetas por comida', () => {
    const F = PF();
    const read = F.readTemplateWeek(TEMPLATES[1].weekPlan, DAYS, MEAL_TYPES);
    assert.equal(read.week.monday.lunch, 'r1', 'la semana muestra la primera receta de la comida');
    const items = plano(read.items);
    assert.deepEqual(items.map(i => [i.day, i.mealType, i.kind]), [['monday', 'lunch', 'recipe'], ['monday', 'lunch', 'food'], ['monday', 'dinner', 'recipe']]);
    assert.equal(items[1].ingredientId, 'manzana');
    assert.equal(items[1].grams, 150);
});

test('al escribir una plantilla con listas sale formato 2 con solo los campos que la plantilla admite', () => {
    const F = PF();
    const items = [
        { kind: 'recipe', recipeId: 'r1', ingredientId: null, grams: null, customLines: null, day: 'monday', mealType: 'lunch', id: 'x' },
        { kind: 'food', recipeId: null, ingredientId: 'manzana', grams: 150, customLines: null, day: 'monday', mealType: 'lunch' }
    ];
    const out = plano(F.writeTemplateWeek(items));
    assert.equal(out.version, 2);
    assert.deepEqual(out.days.monday.lunch, [
        { kind: 'recipe', recipeId: 'r1', ingredientId: null, grams: null },
        { kind: 'food', recipeId: null, ingredientId: 'manzana', grams: 150 }
    ]);
});

test('la semana de la plantilla con alimentos se muestra completa, y al volver a guardarla no se pierden', () => {
    const calls = [];
    const State = loadPlanner(calls);
    State.setCurrentTemplate('t2');
    assert.deepEqual(plano(State.getMealItems('monday', 'lunch')).map(i => i.kind), ['recipe', 'food']);
    // Un cambio en otra comida y luego cambiar de plantilla: la plantilla se guarda con sus alimentos
    State.removeMeal('monday', 'dinner');
    State.setCurrentTemplate('t1');
    const put = calls.find(c => c.method === 'PUT' && c.url === '/api/diet-templates/t2');
    assert.ok(put, 'la plantilla se guarda');
    assert.equal(put.body.weekPlan.version, 2);
    assert.deepEqual(plano(put.body.weekPlan.days.monday.lunch).map(e => e.kind), ['recipe', 'food']);
    assert.equal(put.body.weekPlan.days.monday.dinner, undefined, 'la cena quitada no vuelve');
});

test('guardar en paciente una plantilla con alimentos manda también esos alimentos', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    State.setWeekPlan({ monday: { lunch: 'r1' } }, 'pac-A', null, null);
    State.setCurrentTemplate('t2');
    await State.savePlannerToPatient('pac-A', { monday: { lunch: 'r1', dinner: 'r2' } }, 1500);
    const put = calls.find(c => c.method === 'PUT' && c.url === '/api/planner/pl-A');
    assert.ok(put.body.items.some(i => i.kind === 'food' && i.ingredientId === 'manzana'), 'el alimento va a la semana de la paciente');
});

test('el límite de 2 MB: un cuerpo que pasa el límite se avisa y no se manda', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    State.setWeekPlan({ monday: { lunch: 'r1' } }, 'pac-A', null, {
        items: [{ day: 'monday', mealType: 'lunch', kind: 'food', ingredientId: 'x'.repeat(2.2 * 1024 * 1024), grams: 10 }], foods: {}, recipes: {}
    });
    await assert.rejects(State.savePlannerToPatient('pac-A', { monday: { lunch: 'r1' } }, 2000), /2 MB/);
    assert.equal(calls.filter(c => c.method === 'PUT').length, 0, 'no se manda al servidor');
});

test('si el servidor responde 413, el aviso dice lo mismo: la semana pasa de 2 MB', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    State.setWeekPlan({ monday: { lunch: 'r1' } }, 'pac-A', null, null);
    const original = State._api;
    State._api = async (method, url, body) => {
        if (method === 'PUT' && url.startsWith('/api/planner/')) throw Object.assign(new Error('La solicitud no puede pasar de 2 MB'), { status: 413 });
        return original(method, url, body);
    };
    await assert.rejects(State.savePlannerToPatient('pac-A', { monday: { lunch: 'r1' } }, 2000), /2 MB/);
});
