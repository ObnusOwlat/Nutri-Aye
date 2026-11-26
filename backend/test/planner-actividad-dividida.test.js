// La actividad de la semana vive en state/planner-activity.js y pasa por state/planner.js (3b-2b, división del archivo).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIR = path.join(__dirname, '..', '..', 'frontend', 'public', 'js', 'state');
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const MEAL_TYPES = ['breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'snack', 'dinner'];

function load() {
    const events = [];
    const State = {
        DAYS, VALID_MEAL_TYPES: MEAL_TYPES, emit: (name, data) => events.push(name), _today: () => '2026-11-05', _onLoad() {},
        _data: { dietTemplates: [] }, _find: () => null,
        async _api() { return { id: 'pl-1' }; }
    };
    const context = { State, console, Date, window: { addEventListener() {} }, document: { addEventListener() {} } };
    vm.createContext(context);
    for (const f of ['planner-format.js', 'planner.js', 'planner-activity.js']) vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), context, { filename: f });
    return { State: context.State, events };
}

test('agregar, mover y quitar actividad: el plan de la semana refleja cada cambio', () => {
    const { State, events } = load();
    State.setWeekPlan({}, 'pac-A', null, null);
    assert.equal(State.addActivity('monday', { name: 'Caminata', minutes: 30 }), true);
    const [first] = JSON.parse(JSON.stringify(State.getDayActivities('monday')));
    assert.equal(first.name, 'Caminata');
    assert.equal(State.moveActivity('monday', first.id, 'friday'), true);
    assert.equal(JSON.parse(JSON.stringify(State.getDayActivities('monday'))).length, 0);
    assert.equal(JSON.parse(JSON.stringify(State.getDayActivities('friday'))).length, 1);
    State.removeActivity('friday', first.id);
    assert.equal(JSON.parse(JSON.stringify(State.getActivityPlan())).friday.length, 0);
    assert.ok(events.includes('activityPlan:updated'), 'se emite el cambio de actividad');
});

test('el modo de la grilla: meals por defecto, activity con setMode', () => {
    const { State, events } = load();
    assert.equal(State.getMode(), 'meals');
    State.setMode('activity');
    assert.equal(State.getMode(), 'activity');
    assert.ok(events.includes('plannerMode:changed'));
});
