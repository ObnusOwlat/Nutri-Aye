// Editor de la comida (3b-2b): setMealItems cambia una comida de la semana de la paciente y «Guardar en paciente»
// manda la semana entera. Las otras comidas no cambian y la plantilla no se toca.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FILE = path.join(__dirname, '..', '..', 'frontend', 'public', 'js', 'state', 'planner.js');
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const MEAL_TYPES = ['breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'snack', 'dinner'];

function loadPlanner(calls) {
    const State = {
        DAYS, VALID_MEAL_TYPES: MEAL_TYPES, emit() {}, _today: () => '2026-11-05', _onLoad() {},
        async _api(method, url, body) {
            calls.push({ method, url, body });
            if (method === 'POST' && url === '/api/planner') return { id: 'pl-A' };
            if (method === 'PUT') return { id: 'pl-A' };
            if (method === 'POST' && url.endsWith('/plans')) return { id: 'plan-1' };
            throw new Error(`ruta no prevista: ${method} ${url}`);
        },
        async addPatientPlan(patientId, data) { return State._api('POST', `/api/patients/${patientId}/plans`, data); }
    };
    const context = { State, console, Date, window: { addEventListener() {} }, document: { addEventListener() {} } };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(path.dirname(FILE), 'planner-format.js'), 'utf8'), context, { filename: 'planner-format.js' });
    vm.runInContext(fs.readFileSync(FILE, 'utf8'), context, { filename: FILE });
    return context.State;
}

const semanaA = (State) => State.setWeekPlan({ monday: { lunch: 'r1', dinner: 'r2' } }, 'pac-A', null, {
    items: [
        { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: 'r1', customLines: null },
        { day: 'monday', mealType: 'dinner', kind: 'recipe', recipeId: 'r2', customLines: null }
    ], foods: {}, recipes: {}
});

test('editar el almuerzo con ingredientes propios: la semana guardada lo manda y la cena no cambia', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    semanaA(State);
    const ok = State.setMealItems('monday', 'lunch', [
        { kind: 'recipe', recipeId: 'r1', customLines: [{ ingredientId: 'pollo', grams: 130 }, { ingredientId: 'aceite', grams: 10 }] }
    ]);
    assert.equal(ok, true);
    await State.savePlannerToPatient('pac-A', { monday: { lunch: 'r1', dinner: 'r2' } }, 2000);
    const put = calls.find(c => c.method === 'PUT');
    const lunch = put.body.items.filter(i => i.mealType === 'lunch');
    assert.equal(lunch.length, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(lunch[0].customLines)), [{ ingredientId: 'pollo', grams: 130 }, { ingredientId: 'aceite', grams: 10 }]);
    const dinner = put.body.items.find(i => i.mealType === 'dinner');
    assert.equal(dinner.recipeId, 'r2');
    assert.equal(dinner.customLines, null);
});

test('agregar un alimento suelto a la comida: queda como elemento de la comida, en su lugar', () => {
    const calls = [];
    const State = loadPlanner(calls);
    semanaA(State);
    State.setMealItems('monday', 'lunch', [
        { kind: 'recipe', recipeId: 'r1', customLines: null },
        { kind: 'food', ingredientId: 'manzana', grams: 150 }
    ]);
    const items = State.getMealItems('monday', 'lunch');
    assert.deepEqual(JSON.parse(JSON.stringify(items.map(i => i.kind))), ['recipe', 'food']);
    assert.equal(State.getMealItems('monday', 'dinner')[0].recipeId, 'r2');
});

test('una comida sin lista (semana vieja): editarla crea la lista desde la semana, las demás quedan', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    State.setWeekPlan({ monday: { lunch: 'r1', dinner: 'r2' } }, 'pac-A', null, null);
    State.setMealItems('monday', 'lunch', [{ kind: 'recipe', recipeId: 'r1', customLines: [{ ingredientId: 'pollo', grams: 90 }] }]);
    await State.savePlannerToPatient('pac-A', { monday: { lunch: 'r1', dinner: 'r2' } }, 2000);
    const put = calls.find(c => c.method === 'PUT');
    assert.equal(put.body.items.find(i => i.mealType === 'dinner').recipeId, 'r2');
});
