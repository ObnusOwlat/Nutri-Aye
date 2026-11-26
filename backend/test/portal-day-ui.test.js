// Patient day screen (portal-day.js): after "Terminar" the header counter and bar show what the server ticked (A-1).
// The DOM is faked just enough to read the progress text and bar of the day on screen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DATE = '2026-11-04';
const dayOf = (done = []) => ({
    date: DATE, today: DATE, canTick: true, patientFirstName: 'Ana', orgName: 'Consultorio', meals: [],
    exercises: ['sentadilla', 'caminata'].map(id => ({ id, name: id, done: done.includes(id), sets: 2 }))
});

function fakeEl(tag, attrs = {}, ...kids) {
    const node = { tag, attrs, children: kids.flat().filter(Boolean), textContent: attrs.text ?? '', hidden: !!attrs.hidden };
    Object.assign(node, { addEventListener() {}, append() {}, setAttribute() {}, querySelector: () => null, classList: { toggle() {} } });
    return node;
}
const find = (node, cls) => (node.attrs?.class === cls ? node : node.children?.map(c => find(c, cls)).find(Boolean));

// portal-day.js on a screen with the given server answer; returns the module and a reader of the header counter
function loadDay(answer) {
    let shown = [];
    const app = { replaceChildren: (...nodes) => { shown = nodes; }, querySelector: () => null };
    const window = {
        PortalApi: { api: async () => answer, el: fakeEl, toast() {}, write() {}, pendingBody: () => null, outboxKey: { exercise: () => 'e', meal: () => 'm' } },
        PortalMeals: { renderMeal: () => fakeEl('div') },
        PortalWorkout: { attach() {} },
        scrollTo() {}
    };
    const document = { getElementById: () => app, addEventListener() {} };
    const context = vm.createContext({ window, document, DoseFormat: { formatDose: () => '' }, Event, console });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/public/portal/portal-day.js'), 'utf8'), context);
    const counter = () => ({ text: find({ children: shown }, 'progress-text').textContent, bar: find({ children: shown }, 'progress-bar') });
    return { day: window.PortalDay, counter };
}

test('al terminar el entrenamiento el contador y la barra del encabezado cuentan lo que tildó el servidor', async () => {
    const { day, counter } = loadDay(dayOf());
    await day.setSection('ejercicios');
    assert.equal(counter().text, 'Marcaste 0 de 2 ejercicios');
    day.markDone(DATE, ['sentadilla', 'caminata']);
    assert.equal(counter().text, 'Marcaste 2 de 2 ejercicios');
    assert.equal(counter().bar.value, 2);
});

test('tildar algunos suma solo esos; un día que ya no está en pantalla no se toca', async () => {
    const { day, counter } = loadDay(dayOf());
    await day.setSection('ejercicios');
    day.markDone('2026-11-03', ['sentadilla']);
    assert.equal(counter().text, 'Marcaste 0 de 2 ejercicios');
    day.markDone(DATE, ['sentadilla']);
    assert.equal(counter().text, 'Marcaste 1 de 2 ejercicios');
    assert.equal(counter().bar.value, 1);
});
