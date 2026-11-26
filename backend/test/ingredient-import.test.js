// Botones de importación hasta la API real, con DB ficticia en memoria y DOM simulado.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { api } = require('./helpers');

function screen() {
    const buttons = new Map(), ready = [], errors = [];
    let file = '', modal = null;
    const document = {
        addEventListener: (event, fn) => { if (event === 'DOMContentLoaded') ready.push(fn); },
        getElementById: (id) => ({ addEventListener: (event, fn) => buttons.set(id, fn) }),
        createElement: (tag) => tag === 'input' ? {
            click() { this.onchange({ target: { files: [{ text: file }] } }); }
        } : { innerHTML: '' }
    };
    const context = vm.createContext({
        document, console, Auth: { ready: Promise.resolve() },
        FileReader: class { readAsText(input) { this.onload({ target: { result: input.text } }); } },
        UI: {
            escapeHtml: (value) => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`),
            plural: (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`,
            toastError: (message) => errors.push(message), toastSuccess() {}, toastWarning() {},
            openModal: (config) => { modal = config; }
        },
        fetch: async (url, options = {}) => {
            const request = api()[options.method?.toLowerCase() || 'get'](url);
            const response = await (options.body ? request.send(JSON.parse(options.body)) : request);
            return { ok: response.status < 400, status: response.status, json: async () => response.body };
        }
    });
    const root = path.join(__dirname, '../../frontend/public');
    const scripts = ['js/state/constants.js', 'js/state/core.js', 'js/state/nutrition.js', 'js/state/catalog.js'];
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    scripts.push(...[...html.matchAll(/<script src="(js\/ingredient-import[^"]*\.js)"><\/script>/g)].map(m => m[1]));
    for (const script of scripts) vm.runInContext(fs.readFileSync(path.join(root, script), 'utf8'), context);
    return {
        async load() {
            const loaded = vm.runInContext("new Promise(resolve => State.subscribe('state:ready', resolve))", context);
            ready.forEach(fn => fn());
            await loaded;
        },
        open(kind, text) { file = text; modal = null; errors.length = 0; buttons.get(`btn-import-${kind}`)(); },
        confirm: async () => modal?.onConfirm(),
        get modal() { return modal; }, get errors() { return errors; }
    };
}

test('el CSV no guarda calorías inválidas como cero; un cero explícito sí se conserva', async () => {
    const ui = screen();
    await ui.load();
    ui.open('csv', 'name,kcalPer100g,category\nCSV inválido ficticio,abc,mixed\nAgua ficticia explícita,0,mixed');
    await ui.confirm();
    const rows = (await api().get('/api/ingredients?scope=own&limit=100')).body.data;
    assert.equal(rows.some(i => i.name === 'CSV inválido ficticio'), false, 'una caloría inválida no debe convertirse en un alimento de 0 kcal');
    assert.equal(rows.find(i => i.name === 'Agua ficticia explícita')?.kcalPer100g, 0);
});


test('JSON con filas que no son objetos no rompe la vista; conserva macros de filas posteriores', async () => {
    const ui = screen();
    await ui.load();
    ui.open('json', JSON.stringify([null, [], 42, { name: 'Sin energía ficticio' },
        { name: 'JSON básico ficticio', kcalPer100g: 10 },
        { name: 'JSON completo ficticio', kcalPer100g: '125.5', proteinPer100g: '9.5', fatPer100g: 2 }
    ]));
    assert.ok(ui.modal, 'se muestra la revisión de filas, sin TypeError');
    assert.match(ui.modal.content.innerHTML, /Fila 1/);
    assert.match(ui.modal.content.innerHTML, /Proteínas: 9.5 g/);
    assert.equal(ui.errors.length, 0);
    await ui.confirm();
    const rows = (await api().get('/api/ingredients?scope=own&limit=100')).body.data;
    assert.equal(rows.some(i => i.name === 'Sin energía ficticio'), false);
    const full = rows.find(i => i.name === 'JSON completo ficticio');
    assert.equal(full.kcalPer100g, 125.5);
    assert.equal(full.proteinPer100g, 9.5);
});

test('calorías vacías, negativas o con texto no se importan; CSV con comillas y decimal local sí', async () => {
    const ui = screen();
    await ui.load();
    const invalid = ['abc', '', '   ', '-2', 'Infinity', 'NaN', '12kcal'];
    ui.open('csv', 'name,kcalPer100g,category\n' + invalid.map((v, n) => `Inválido ${n} ficticio,${v},mixed`).join('\n'));
    assert.equal(ui.modal.hideConfirm, true);
    assert.match(ui.modal.content.innerHTML, /No hay alimentos válidos/);
    await ui.confirm();
    let rows = (await api().get('/api/ingredients?scope=own&limit=100')).body.data;
    assert.equal(rows.some(i => /^Inválido \d ficticio$/.test(i.name)), false);
    ui.open('csv', '\uFEFFnombre,calorías,categoría\r\n"Pera, con ""piel"" ficticia","12,5",fruta');
    await ui.confirm();
    rows = (await api().get('/api/ingredients?scope=own&limit=100')).body.data;
    const food = rows.find(i => i.name === 'Pera, con "piel" ficticia');
    assert.equal(food.kcalPer100g, 12.5);
    assert.equal(food.category, 'fruits');
});

test('un JSON que no es lista y un CSV con comillas sin cerrar explican el error sin abrir confirmación', async () => {
    const ui = screen();
    await ui.load();
    ui.open('json', '{"name":"Objeto suelto ficticio"}');
    assert.equal(ui.modal, null);
    assert.match(ui.errors[0], /lista de alimentos/);
    ui.open('csv', 'name,kcalPer100g\n"Sin cerrar,100');
    assert.equal(ui.modal, null);
    assert.match(ui.errors[0], /comillas sin cerrar/);
});
