// R94-06: «Guardar en paciente» no guarda la semana de una paciente en otra. Carga planner.js en un contexto aislado
// con un State simulado que registra cada llamada a la API.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FILE = path.join(__dirname, '..', '..', 'frontend', 'public', 'js', 'state', 'planner.js');
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const MEAL_TYPES = ['breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'snack', 'dinner'];

const TEMPLATES = [{ id: 't1', goal: 'maintenance', dailyTarget: 2000, weekPlan: { monday: { lunch: 'r1' } }, activityPlan: null }];

function loadPlanner(calls) {
    const State = {
        DAYS, VALID_MEAL_TYPES: MEAL_TYPES, emit() {}, _today: () => '2026-11-05', _onLoad() {},
        _data: { dietTemplates: TEMPLATES }, _find: (list, id) => State._data[list].find(x => x.id === id) || null,
        async _api(method, url, body) {
            calls.push({ method, url, body });
            if (method === 'POST' && url === '/api/planner') return { id: `pl-${body.patientId}` };
            if (method === 'PUT') return { id: url.split('/').pop() };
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

// La semana cargada es la de la paciente A
const loadWeekOf = (State, patientId) => State.setWeekPlan({ monday: { lunch: 'r1' } }, patientId, null, {
    items: [{ day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: 'r1' }], foods: {}, recipes: {}
});

test('la semana cargada es de la paciente A: guardar para B se rechaza y no llega a la API', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    loadWeekOf(State, 'pac-A');
    await assert.rejects(
        State.savePlannerToPatient('pac-B', { monday: { lunch: 'r1' } }, 2000),
        error => /no es de esta paciente/.test(error.message)
    );
    assert.equal(calls.length, 0, 'ninguna llamada a la API');
});

test('la semana cargada es de la paciente A: guardar para A sigue funcionando', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    loadWeekOf(State, 'pac-A');
    await State.savePlannerToPatient('pac-A', { monday: { lunch: 'r1' } }, 2000);
    assert.ok(calls.some(c => c.method === 'PUT'), 'la semana de A se guarda');
});

test('nada cargado todavía (la carga de B falló): guardar para B se rechaza', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    await assert.rejects(State.savePlannerToPatient('pac-B', { monday: { lunch: 'r1' } }, 2000));
    assert.equal(calls.length, 0);
});

// R94-08: elegir una plantilla con una paciente cargada no cambia a quién se guarda la semana de la paciente
test('paciente A cargada, después se elige una plantilla: guardar para A sigue funcionando', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    loadWeekOf(State, 'pac-A');
    State.setCurrentTemplate('t1');
    await State.savePlannerToPatient('pac-A', { monday: { lunch: 'r1' } }, 2000);
    assert.ok(calls.some(c => c.method === 'PUT' && c.url === '/api/planner/pl-pac-A'), 'la semana de A se guarda aunque la plantilla esté en pantalla');
});

test('paciente B cargada, después se elige una plantilla: guardar para B sigue funcionando', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    loadWeekOf(State, 'pac-B');
    State.setCurrentTemplate('t1');
    await State.savePlannerToPatient('pac-B', { monday: { lunch: 'r1' } }, 2000);
    assert.ok(calls.some(c => c.method === 'PUT'), 'la semana de B se guarda');
});

test('paciente A cargada, plantilla en pantalla, se elige B y falla su carga: guardar para B no pisa a B', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    loadWeekOf(State, 'pac-A');
    State.setCurrentTemplate('t1');
    // La carga de B falló: lo último cargado sigue siendo A
    await assert.rejects(State.savePlannerToPatient('pac-B', { monday: { lunch: 'r1' } }, 2000), /no es de esta paciente/);
    assert.equal(calls.length, 0, 'ninguna llamada a la API');
});

// R94-09: A cargada, «Sin paciente» (plantilla en pantalla), se vuelve a elegir A y esa carga falla: no se guarda la plantilla en A
test('A cargada, plantilla, se vuelve a elegir A y la carga falla: guardar para A no pisa su semana', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    loadWeekOf(State, 'pac-A');
    State.setCurrentTemplate('t1');
    // La pantalla cambia de paciente (Sin paciente → A): se olvida la semana cargada y la carga de A falla
    State.forgetLoadedWeek();
    await assert.rejects(State.loadPatientWeek('pac-A'));
    const before = calls.length;
    await assert.rejects(State.savePlannerToPatient('pac-A', { monday: { lunch: 'r1' } }, 2000), /no es de esta paciente/);
    assert.equal(calls.length, before, 'ninguna escritura a la API');
});

// R94-10: imprimir desde la ficha carga la semana de otra paciente, pero no cambia la paciente de la pantalla
test('A cargada en el planificador, se carga B desde la impresión (sin cambiar la pantalla): guardar para A sigue', async () => {
    const calls = [];
    const State = loadPlanner(calls);
    loadWeekOf(State, 'pac-A');
    // La impresión carga B y atrapa el error si falla (print-dialog.js): el GET de B no responde
    await State.loadPatientWeek('pac-B').catch(() => {});
    await State.savePlannerToPatient('pac-A', { monday: { lunch: 'r1' } }, 2000);
    assert.ok(calls.some(c => c.method === 'PUT' && c.url === '/api/planner/pl-pac-A'), 'la semana de A se guarda');
});
