// R94-05: el aviso de «la semana se guardó» distingue un rechazo confirmado del POST de una respuesta perdida.
// Carga frontend/public/js/state/planner.js en un contexto aislado con un State simulado: solo se prueba el mensaje.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FILE = path.join(__dirname, '..', '..', 'frontend', 'public', 'js', 'state', 'planner.js');
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const MEAL_TYPES = ['breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'snack', 'dinner'];

// planPost: lo que hace el POST de /api/patients/:id/plans (un Error con status = el servidor respondió; sin status = se cortó la respuesta)
function loadPlanner(planPost) {
    const State = {
        DAYS, VALID_MEAL_TYPES: MEAL_TYPES, emit() {}, _today: () => '2026-11-05', _onLoad() {},
        async _api(method, url) {
            if (method === 'POST' && url === '/api/planner') return { id: 'pl-1' };
            if (method === 'PUT' && url === '/api/planner/pl-1') return { id: 'pl-1' };
            throw new Error(`ruta no prevista: ${method} ${url}`);
        },
        async addPatientPlan() { return planPost(); }
    };
    const context = { State, console, Date, window: { addEventListener() {} }, document: { addEventListener() {} } };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(path.dirname(FILE), 'planner-format.js'), 'utf8'), context, { filename: 'planner-format.js' });
    vm.runInContext(fs.readFileSync(FILE, 'utf8'), context, { filename: FILE });
    // Semana de paciente con una lista: el camino que copia la semana guardada (R94-04)
    context.State.setWeekPlan({ monday: { lunch: 'r1' } }, 'pac-1', null, {
        items: [{ day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: 'r1' }], foods: {}, recipes: {}
    });
    return context.State;
}

test('rechazo confirmado del POST del plan: dice que no se creó el plan y muestra el motivo', async () => {
    const refused = Object.assign(new Error('Ya hay un plan en curso'), { status: 409 });
    const State = loadPlanner(async () => { throw refused; });
    await assert.rejects(
        State.savePlannerToPatient('pac-1', { monday: { lunch: 'r1' } }, 2000),
        error => error.message === 'La semana se guardó, pero no se creó el plan: Ya hay un plan en curso'
    );
});

test('respuesta perdida tras el POST: no afirma que el plan no se creó; pide revisar Planes', async () => {
    // Un corte de red no deja status: el servidor pudo haber creado el plan
    const lost = new TypeError('Failed to fetch');
    const State = loadPlanner(async () => { throw lost; });
    await assert.rejects(
        State.savePlannerToPatient('pac-1', { monday: { lunch: 'r1' } }, 2000),
        error => error.message === 'La semana se guardó, pero no se pudo confirmar el plan; revisá Planes antes de reintentar'
    );
});
