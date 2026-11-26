const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Minimal DOM: execute the actual screen's event handlers without a browser or network.
function element(tag, attrs = {}, ...children) {
    const node = {
        tag, attrs, children: children.filter(Boolean), dataset: {}, disabled: !!attrs.disabled,
        textContent: attrs.text || '', append(...items) { this.children.push(...items); },
        addEventListener() {},
        querySelectorAll(selector) {
            return this.children.flatMap(child => [
                ...(child.tag === selector ? [child] : []), ...child.querySelectorAll(selector)
            ]);
        }
    };
    if ('data-undo' in attrs) node.dataset.undo = attrs['data-undo'];
    return node;
}

// A fake server with the real rules: taps apply up to 10 000 ml, the undo stack is per day, and a
// repeated tapId changes nothing. `loseAnswer` drops the first answer of a tap (the tap did happen).
function fakeServer({ initial, loseAnswer = false }) {
    let day = '2026-10-28';
    const days = { [day]: { ml: initial, stack: [], seen: new Map() } };
    const requests = [];
    let lost = loseAnswer;
    const dayState = () => (days[day] ||= { ml: 0, stack: [], seen: new Map() });
    const answer = (d) => ({ ml: d.ml, undoableMl: d.stack.length ? d.stack[d.stack.length - 1] : 0 });
    const api = async (url, options) => {
        if (!options) return { today: day, officeWeights: [], water: [{ date: day, ml: dayState().ml }], waterTarget: null, undoableMl: answer(dayState()).undoableMl };
        const body = JSON.parse(options.body);
        requests.push({ url, ...body });
        const d = dayState();
        if (d.seen.has(body.tapId)) return { ...answer(d), ...d.seen.get(body.tapId) };
        if (url.endsWith('/undo')) {
            const applied = d.stack.pop() ?? 0;
            d.ml -= applied;
            const result = { undoneMl: applied };
            d.seen.set(body.tapId, result);
            return { ...answer(d), ...result };
        }
        const before = d.ml;
        d.ml = Math.min(10000, Math.max(0, d.ml + body.deltaMl));
        const applied = d.ml - before;
        d.stack.push(applied);
        const result = { appliedMl: applied };
        d.seen.set(body.tapId, result);
        if (lost) {
            lost = false;
            throw Object.assign(new Error('respuesta perdida'), { status: 0 });
        }
        return { ...answer(d), ...result };
    };
    return { api, requests, nextDay: () => { day = '2026-10-29'; }, state: () => dayState() };
}

async function screen(server) {
    const app = { replaceChildren(...nodes) { this.children = nodes; } };
    // The reminders card is another script of the page: an empty card keeps the screen's own logic under test
    const window = {
        PortalApi: { api: server.api, el: element, toast() {}, reportError() {} },
        PortalReminders: { card: async () => element('section', {}) },
        PortalRecords: { card: async () => element('section', {}) },
        scrollTo() {}
    };
    const context = vm.createContext({ window, document: { getElementById: () => app } });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/public/portal/portal-progress-ui.js'), 'utf8'), context);
    await window.PortalProgress.show();
    return { buttons: () => app.children[1].querySelectorAll('button'), show: () => window.PortalProgress.show() };
}

test('Deshacer muestra lo que el servidor aplicó (100 ml, no los 500 del botón) y lo quita', async () => {
    const server = fakeServer({ initial: 9900 });
    const ui = await screen(server);
    await ui.buttons()[1].attrs.onClick();
    assert.equal(ui.buttons()[2].textContent, 'Deshacer 100 ml');
    await ui.buttons()[2].attrs.onClick();
    assert.equal(server.requests[1].url, '/portal-api/water/undo');
    assert.equal(server.state().ml, 9900);
    assert.equal(ui.buttons()[2].disabled, true);
});

test('si el toque no agregó nada al tope, no habilita Deshacer', async () => {
    const server = fakeServer({ initial: 10000 });
    const ui = await screen(server);
    await ui.buttons()[1].attrs.onClick();
    assert.equal(ui.buttons()[2].disabled, true);
    assert.equal(server.state().ml, 10000);
});

test('respuesta perdida reintenta el mismo toque sin sumar dos veces; otro día no hay nada que deshacer', async () => {
    const server = fakeServer({ initial: 9900, loseAnswer: true });
    const ui = await screen(server);
    await ui.buttons()[1].attrs.onClick();          // the tap happened, the answer was lost
    await ui.buttons()[1].attrs.onClick();          // the retry carries the same id
    assert.equal(server.requests[0].tapId, server.requests[1].tapId);
    assert.equal(server.state().ml, 10000, 'sumó una sola vez');
    await ui.buttons()[2].attrs.onClick();
    assert.equal(server.state().ml, 9900);
    server.nextDay();
    await ui.show();
    assert.equal(ui.buttons()[2].disabled, true, 'el día nuevo no tiene nada que deshacer');
});
