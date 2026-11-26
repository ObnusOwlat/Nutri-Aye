const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// The outbox of portal-api.js, run as the browser runs it: a fake localStorage, a fake server, timers and a fetch that
// can be cut (no signal), answered with an error once, or failing for good. The real server rules: a state is applied
// by its key, so repeats change nothing.
function fakeBrowser() {
    const storage = new Map();
    const server = { online: true, received: [], failNext: null, failAll: null, hold: null, state: new Map(), unauthorized: false };
    const listeners = {};
    const timers = [];
    const toastBox = { textContent: '', hidden: true };
    const dispatched = [];
    const reply = (status, data) => ({ ok: status < 400, status, json: async () => data });
    const fetch = async (url, options = {}) => {
        if (!server.online) throw new TypeError('Failed to fetch');
        if (server.hold) await server.hold;
        if (server.unauthorized) return reply(401, { error: 'Iniciá sesión para continuar' });
        if (server.failAll) return reply(server.failAll, { error: 'Falla del servidor' });
        if (server.failNext) {
            const failure = server.failNext;
            server.failNext = null;
            return reply(failure.status, { error: failure.error });
        }
        const body = JSON.parse(options.body);
        server.received.push({ url, body });
        server.state.set(`${url}|${body.date}|${body.itemId || body.mealType}`, body);
        return reply(200, { success: true, data: body });
    };
    const document = {
        visibilityState: 'visible',
        getElementById: () => toastBox,
        addEventListener: (type, fn) => { (listeners[`doc:${type}`] ||= []).push(fn); },
        dispatchEvent: (event) => {
            dispatched.push(event.type);
            (listeners[`doc:${event.type}`] || []).forEach(fn => fn(event));
        }
    };
    const window = {
        addEventListener: (type, fn) => { (listeners[`win:${type}`] ||= []).push(fn); }
    };
    const localStorage = {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => storage.set(k, String(v)),
        removeItem: (k) => storage.delete(k),
        key: (i) => [...storage.keys()][i] ?? null,
        get length() { return storage.size; }
    };
    const setTimeoutFake = (fn, ms) => { timers.push({ fn, ms, cleared: false, fired: false }); return timers.length; };
    const clearTimeoutFake = (id) => { if (timers[id - 1]) timers[id - 1].cleared = true; };
    const context = vm.createContext({
        window, document, localStorage, fetch, Event: class { constructor(type) { this.type = type; } },
        setTimeout: setTimeoutFake, clearTimeout: clearTimeoutFake, JSON, Map, Promise, console
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/public/portal/portal-api.js'), 'utf8'), context);
    return {
        api: window.PortalApi, server, storage, toastBox, dispatched,
        reconnect: () => {
            server.online = true;
            return Promise.all((listeners['win:online'] || []).map(fn => fn()));
        },
        // Runs the timers that are due (retries, the toast's timeout) and waits for what they start
        runTimers: async () => {
            const due = timers.filter(t => !t.cleared && !t.fired);
            due.forEach(t => { t.fired = true; });
            await Promise.all(due.map(t => t.fn()));
            return due.map(t => t.ms);
        },
        timers
    };
}

const KEY = 'na:outbox:acceso-1';
const DAY = '2026-10-28';
const exercise = { date: DAY, itemId: 'ej-1', done: true, effort: null };
const exerciseWrite = (api, body = exercise) => [api.outboxKey.exercise(DAY, body.itemId), '/portal-api/checks', body];

test('sin señal el tilde queda pendiente (no se revierte) y se envía al volver la red', async () => {
    const browser = fakeBrowser();
    const { api, server, storage } = browser;
    api.openOutbox('acceso-1');
    server.online = false;
    const { pending } = await api.write(...exerciseWrite(api));
    assert.equal(pending, true);
    assert.equal(server.received.length, 0);
    assert.ok(storage.get(KEY).includes('ej-1'), 'quedó guardado en el teléfono');
    assert.deepEqual(api.pendingBody(api.outboxKey.exercise(DAY, 'ej-1')), exercise);

    await browser.reconnect();
    assert.equal(server.received.length, 1, 'se envió una vez');
    assert.equal(api.pendingBody(api.outboxKey.exercise(DAY, 'ej-1')), null);
    assert.equal(storage.has(KEY), false, 'la cola vacía no deja nada guardado');
});

test('el doble envío no duplica: una marca por clave y gana el último estado', async () => {
    const browser = fakeBrowser();
    const { api, server } = browser;
    api.openOutbox('acceso-1');
    const key = api.outboxKey.meal(DAY, 'lunch');
    server.online = false;
    await api.write(key, '/portal-api/meal-checks', { date: DAY, mealType: 'lunch', status: 'followed', note: null });
    await api.write(key, '/portal-api/meal-checks', { date: DAY, mealType: 'lunch', status: 'skipped', note: null });
    await browser.reconnect();
    await browser.reconnect();
    assert.equal(server.received.length, 1, 'un solo envío');
    assert.equal(server.received[0].body.status, 'skipped', 'llegó el último estado, no el viejo');
});

test('una respuesta que el servidor rechaza no queda en la cola y se le devuelve a quien la hizo', async () => {
    const browser = fakeBrowser();
    const { api, server } = browser;
    api.openOutbox('acceso-1');
    server.failNext = { status: 400, error: 'Solo podés marcar hoy y los dos días anteriores' };
    const key = api.outboxKey.exercise('2026-10-20', 'ej-1');
    await assert.rejects(api.write(key, '/portal-api/checks', { ...exercise, date: '2026-10-20' }), /Solo podés marcar/);
    assert.equal(api.pendingBody(key), null);
});

test('dos escrituras sobre el mismo tilde: la vieja que el servidor rechaza no revierte la nueva', async () => {
    const browser = fakeBrowser();
    const { api, server } = browser;
    api.openOutbox('acceso-1');
    const key = api.outboxKey.exercise(DAY, 'ej-1');
    let release;
    server.hold = new Promise((resolve) => { release = resolve; });
    const first = api.write(key, '/portal-api/checks', { ...exercise, done: true });
    const second = api.write(key, '/portal-api/checks', { ...exercise, done: false });
    server.failNext = { status: 400, error: 'Solo podés marcar hoy y los dos días anteriores' };
    server.hold = null;
    release();
    const a1 = await first;
    const a2 = await second;
    assert.equal(a1.superseded, true, 'la vieja no pinta la pantalla');
    assert.equal(a2.superseded, false);
    assert.equal(a2.pending, false, 'la nueva se guardó');
    assert.equal(server.received.length, 1);
    assert.equal(server.received[0].body.done, false, 'llegó la nueva');
    assert.equal(api.pendingBody(key), null);
});

test('al salir se vacía la cola: lo pendiente no queda en el teléfono', async () => {
    const browser = fakeBrowser();
    const { api, server, storage } = browser;
    api.openOutbox('acceso-1');
    server.online = false;
    await api.write(...exerciseWrite(api));
    assert.ok(storage.has(KEY));
    api.clearOutbox();
    assert.equal(storage.has(KEY), false);
    assert.equal(api.pendingBody(api.outboxKey.exercise(DAY, 'ej-1')), null);
});

test('una sesión vencida vacía la cola (no se envía con otra cuenta ni queda guardada)', async () => {
    const browser = fakeBrowser();
    const { api, server, storage } = browser;
    api.openOutbox('acceso-1');
    server.online = false;
    await api.write(...exerciseWrite(api));
    server.online = true;
    server.unauthorized = true;
    await api.syncNow();
    assert.equal(storage.has(KEY), false);
    assert.equal(server.received.length, 0);
});

test('una sesión que vence mientras se escribe: la escritura falla y no se muestra como guardada', async () => {
    const browser = fakeBrowser();
    const { api, server, storage } = browser;
    api.openOutbox('acceso-1');
    server.unauthorized = true;
    await assert.rejects(api.write(...exerciseWrite(api)), (err) => err.status === 401);
    assert.equal(storage.has(KEY), false);
    assert.ok(browser.dispatched.includes('portal:sesion-vencida'));
});

test('al abrir la app se retoma lo que quedó del último uso', async () => {
    const browser = fakeBrowser();
    const { api, server, storage } = browser;
    api.openOutbox('acceso-1');
    server.online = false;
    await api.write(...exerciseWrite(api));
    api.openOutbox('acceso-1');
    assert.equal(api.pendingBody(api.outboxKey.exercise(DAY, 'ej-1')).done, true);
    server.online = true;
    await api.syncNow();
    assert.equal(server.received.length, 1);
    assert.equal(storage.has(KEY), false);
});

test('el servidor rechaza una marca vieja mientras vuelve la red: se avisa para releer el día', async () => {
    const browser = fakeBrowser();
    const { api, server } = browser;
    api.openOutbox('acceso-1');
    server.online = false;
    await api.write(api.outboxKey.exercise(DAY, 'ej-1'), '/portal-api/checks', exercise);
    await api.write(api.outboxKey.exercise(DAY, 'ej-2'), '/portal-api/checks', { ...exercise, itemId: 'ej-2' });
    server.online = true;
    server.failNext = { status: 400, error: 'Ese ejercicio ya no está en el plan' };
    await api.syncNow();
    assert.ok(browser.dispatched.includes('portal:outbox-changed'), 'la pantalla vuelve a leer el día');
    assert.match(browser.toastBox.textContent, /ya no está en el plan/);
    assert.equal(api.pendingBody(api.outboxKey.exercise(DAY, 'ej-1')), null, 'la rechazada sale de la cola');
    assert.equal(server.received.length, 1, 'la otra sí se envió');
});

test('al abrir una sesión se borran las colas de otros accesos; purgeOutboxes() borra todas', async () => {
    const browser = fakeBrowser();
    browser.storage.set('na:outbox:acceso-viejo', JSON.stringify([['ex|x|y', { path: '/portal-api/checks', body: {}, at: Date.now(), tries: 0 }]]));
    browser.api.openOutbox('acceso-1');
    assert.equal(browser.storage.has('na:outbox:acceso-viejo'), false);
    browser.storage.set('na:outbox:otro', '[]');
    browser.api.purgeOutboxes();
    assert.equal([...browser.storage.keys()].some(k => k.startsWith('na:outbox:')), false);
});

test('una marca de más de tres días no se reenvía: se descarta al abrir', () => {
    const browser = fakeBrowser();
    const old = Date.now() - 4 * 24 * 60 * 60 * 1000;
    browser.storage.set(KEY, JSON.stringify([['ex|2026-10-24|ej-1', { path: '/portal-api/checks', body: { date: '2026-10-24', itemId: 'ej-1', done: true }, at: old, tries: 0 }]]));
    browser.api.openOutbox('acceso-1');
    assert.equal(browser.api.pendingBody('ex|2026-10-24|ej-1'), null);
    assert.equal(browser.storage.has(KEY), false);
});

test('un 5xx que no cede: tras cinco intentos la marca se descarta y se dice', async () => {
    const browser = fakeBrowser();
    const { api, server } = browser;
    api.openOutbox('acceso-1');
    server.online = false;
    await api.write(...exerciseWrite(api));
    server.online = true;
    server.failAll = 500;
    for (let i = 1; i <= 4; i++) {
        await api.syncNow();
        assert.ok(api.pendingBody(api.outboxKey.exercise(DAY, 'ej-1')), `sigue en la cola tras ${i} intento(s)`);
    }
    await api.syncNow();
    assert.equal(api.pendingBody(api.outboxKey.exercise(DAY, 'ej-1')), null);
    assert.match(browser.toastBox.textContent, /se descartó/);
});

test('un 429 no reintenta de inmediato: lo intenta de nuevo en un minuto', async () => {
    const browser = fakeBrowser();
    const { api, server } = browser;
    api.openOutbox('acceso-1');
    server.failNext = { status: 429, error: 'Demasiados toques seguidos: esperá un minuto' };
    const { pending } = await api.write(...exerciseWrite(api));
    assert.equal(pending, true);
    assert.equal(server.received.length, 0);
    assert.deepEqual(browser.timers.map(t => t.ms), [60000], 'un solo reintento, al minuto');
    await browser.runTimers();
    assert.equal(server.received.length, 1);
    assert.equal(api.pendingBody(api.outboxKey.exercise(DAY, 'ej-1')), null);
});
