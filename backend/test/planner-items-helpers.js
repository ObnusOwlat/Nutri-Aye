// Ayudas compartidas de las pruebas de comidas como lista (3b-1). No es un archivo de pruebas: lo importan
// planner-items.test.js y planner-items-respaldo.test.js.
const { api, db } = require('./helpers');
const { plannerUpdate } = require('../src/validation/planner');

const planner = async (patientId) => (await api().post('/api/planner').send({ patientId })).body.data;
const plannerRow = (plannerId) => db.prepare('SELECT * FROM week_planner WHERE id = ?').get(plannerId);
const mirrorRows = (plannerId) => db.prepare('SELECT day, meal_type, recipe_id FROM week_planner_meals WHERE planner_id = ? ORDER BY rowid').all(plannerId);

// Spy on the planner schema: a request refused by the count must never reach zod
function countValidations() {
    const original = plannerUpdate.safeParse;
    const state = { calls: 0 };
    plannerUpdate.safeParse = (...args) => { state.calls++; return original.apply(plannerUpdate, args); };
    state.restore = () => { plannerUpdate.safeParse = original; };
    return state;
}

module.exports = { planner, plannerRow, mirrorRows, countValidations };
