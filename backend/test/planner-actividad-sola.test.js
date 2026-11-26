// A11-01: in the planner's activity mode, Guardar saves the activity even with no meals.
// Without meals the save must not start a new active plan: that would complete the patient's current one.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS = path.join(__dirname, '../../frontend/public/js');
const DAYS = ['monday', 'tuesday'];
const MEALS = ['breakfast', 'lunch'];
const emptyWeek = () => Object.fromEntries(DAYS.map(d => [d, Object.fromEntries(MEALS.map(m => [m, null]))]));
const walk = { id: 'a1', name: 'Caminata', minutes: 30 };

// State of the planner (state/planner.js) with the server calls recorded
function plannerState() {
    const calls = [];
    const State = {
        DAYS, VALID_MEAL_TYPES: MEALS,
        _data: { dietTemplates: [], recipes: [], ingredients: [] },
        _find: (list, id) => State._data[list].find(x => x.id === id) || null,
        _put() {}, _drop() {}, _replaceAll() {}, _onLoad() {}, _today: () => '2026-11-04',
        emit() {}, subscribe() {}, getRecipe: () => null,
        _api: async (method, url, body) => { calls.push({ method, url, body }); return { id: 'pl1' }; },
        addPatientPlan: async (patientId, data) => { calls.push({ addPatientPlan: { patientId, data } }); return {}; }
    };
    const context = vm.createContext({ State, console, window: { addEventListener() {} } });
    vm.runInContext(fs.readFileSync(path.join(JS, 'state/planner-format.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(JS, 'state/planner.js'), 'utf8'), context);
    return { S: vm.runInContext('State', context), calls };
}

// The save button of the planner (planner-patient.js) with the same stubs as the screen
function plannerScreen({ meals, activity }) {
    const toasts = [];
    const saves = [];
    let onSave, onChange;
    const elements = {
        'planner-patient-select': { value: 'p1', addEventListener: (ev, fn) => { if (ev === 'change') onChange = fn; } },
        'daily-target': { value: '2000' },
        'planner-diet-goal': { value: 'mantener' },
        'btn-save-patient-plan': { addEventListener: (ev, fn) => { if (ev === 'click') onSave = fn; } },
        'btn-print-week': { addEventListener() {} }
    };
    const State = {
        getPatients: () => [{ id: 'p1', firstName: 'Ana', lastName: 'Pérez' }],
        getPatient: () => ({ id: 'p1', firstName: 'Ana' }),
        subscribe() {}, emit() {},
        getPatientContext: () => null,
        updateDietProfile() {},
        getDietProfile: () => ({ dailyTarget: 2000, planDailyTarget: 2000 }),
        getWeekPlan: () => meals,
        hasMeals: () => Object.values(meals).some(day => Object.values(day).some(m => m)),
        getActivityPlan: () => activity,
        getLoadedActivity: () => null,
        getLoadedItems: () => null,
        setWeekPlan() {}, setCurrentTemplate() {}, getCurrentTemplateId: () => null,
        loadPatientWeek: async () => null,
        forgetLoadedWeek: () => {},
        savePlannerToPatient: async (...args) => { saves.push(args); }
    };
    const UI = {
        escapeHtml: (v) => String(v),
        toastWarning: (m) => toasts.push(['warning', m]),
        toastSuccess: (m) => toasts.push(['success', m]),
        toastError: (m) => toasts.push(['error', m]),
        toastInfo: (m) => toasts.push(['info', m])
    };
    const context = vm.createContext({
        State, UI, PrintPlan: { fromPlanner() {} },
        document: { getElementById: (id) => elements[id] || null }
    });
    vm.runInContext(fs.readFileSync(path.join(JS, 'planner-patient.js'), 'utf8'), context);
    const PlannerPatient = vm.runInContext('PlannerPatient', context);
    PlannerPatient.init();
    return { click: () => onSave(), change: () => onChange(), saves, toasts };
}

const withActivity = { monday: [walk], tuesday: [] };
const noActivity = { monday: [], tuesday: [] };

test('la actividad sola se guarda: la pantalla llama a guardar y no avisa que faltan comidas', async () => {
    const screen = plannerScreen({ meals: emptyWeek(), activity: withActivity });
    screen.change();
    await screen.click();
    assert.equal(screen.saves.length, 1, 'debe guardarse la actividad');
    assert.deepEqual(screen.toasts.filter(([kind]) => kind === 'warning'), []);
});

test('sin actividad ni comidas, el aviso sigue y no se envía nada', async () => {
    const screen = plannerScreen({ meals: emptyWeek(), activity: noActivity });
    screen.change();
    await screen.click();
    assert.equal(screen.saves.length, 0);
    assert.deepEqual(screen.toasts, [['warning', 'No hay comidas para guardar']]);
});

test('guardar actividad sin comidas no crea un plan activo que reemplace el vigente', async () => {
    const { S, calls } = plannerState();
    S.setWeekPlan(emptyWeek(), 'p1', withActivity);

    await S.savePlannerToPatient('p1', S.getWeekPlan(), 2000);

    const put = calls.find(c => c.method === 'PUT');
    assert.ok(put, 'la actividad va en el PUT del planificador');
    assert.deepEqual(put.body.activityPlan.monday.map(i => i.name), ['Caminata']);
    assert.equal(calls.some(c => c.addPatientPlan), false, 'no debe crear un plan nuevo sin comidas');
});

test('guardar comidas sigue creando el plan del paciente', async () => {
    const { S, calls } = plannerState();
    const week = emptyWeek();
    week.monday.lunch = 'receta1';
    S.setWeekPlan(week, 'p1', noActivity);

    await S.savePlannerToPatient('p1', S.getWeekPlan(), 2000);

    assert.ok(calls.some(c => c.addPatientPlan), 'con comidas se crea el plan');
});
