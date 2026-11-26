const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const JS = path.join(__dirname, '../../frontend/public/js');
const settle = () => new Promise(resolve => setImmediate(resolve));

function screen() {
    const nodes = new Map();
    const node = id => {
        if (!nodes.has(id)) nodes.set(id, { innerHTML: '', classList: { toggle() {} }, addEventListener() {} });
        return nodes.get(id);
    };
    const pending = [];
    let init;
    const ctx = vm.createContext({
        URLSearchParams, setTimeout, clearTimeout,
        document: { getElementById: node, querySelector: node, querySelectorAll: () => [], addEventListener: (e, f) => { init = f; } },
        IngredientList: { bind() {}, listHtml: rows => rows.map(r => r.name).join(','), pagerHtml: p => `página ${p.page}` },
        IngredientFilters: { create: () => ({ summaryHtml: () => '', query: () => ({}), countLocal: () => ({}),
            setCounts: counts => { node('counts').innerHTML = counts.marker; }, matches: () => true, active: () => false }) },
        IngredientForm: { showAdd() {} }, FoodPrefs: { hideImported: () => false },
        State: { subscribe() {}, getIngredients: () => [{ name: 'Propio ficticio', source: 'user' }] },
        UI: { plural: n => String(n), escapeHtml: x => x },
        fetch: url => new Promise((resolve, reject) => pending.push({ url, resolve, reject }))
    });
    if (fs.existsSync(path.join(JS, 'ingredient-search.js'))) vm.runInContext(fs.readFileSync(path.join(JS, 'ingredient-search.js'), 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(path.join(JS, 'ingredients.js'), 'utf8'), ctx);
    init();
    return { api: vm.runInContext('Ingredients', ctx), node, pending };
}
const respond = (p, body) => p.resolve({ ok: true, json: async () => body });
const answer = (pending, name) => {
    respond(pending[0], { data: [{ name }], pagination: { page: 1 } });
    respond(pending[1], { success: true, data: { marker: name } });
};

test('catálogo tardío no pisa lista, paginador ni facetas al volver a propios', async () => {
    const { api, node, pending } = screen();
    api.setView('catalog');
    api.setView('own');
    const before = ['ingredients-list', 'ingredients-pager', 'counts'].map(id => node(id).innerHTML);
    answer(pending, 'Catálogo viejo ficticio');
    await settle();
    assert.deepEqual(['ingredients-list', 'ingredients-pager', 'counts'].map(id => node(id).innerHTML), before);
});

test('error tardío de catálogo no reemplaza los alimentos propios', async () => {
    const { api, node, pending } = screen();
    api.setView('catalog'); api.setView('own');
    pending[0].reject(new Error('Error anterior')); respond(pending[1], {});
    await settle();
    assert.equal(node('ingredients-list').innerHTML, 'Propio ficticio');
});

test('otra búsqueda de catálogo sí descarta la respuesta anterior', async () => {
    const { api, node, pending } = screen();
    api.setView('catalog'); api.setView('catalog');
    answer(pending.slice(2), 'Resultado actual'); await settle();
    answer(pending, 'Resultado viejo'); await settle();
    assert.equal(node('ingredients-list').innerHTML, 'Resultado actual');
    assert.equal(node('counts').innerHTML, 'Resultado actual');
});

function queryClient(fetch) {
    const ctx = vm.createContext({ fetch, URLSearchParams });
    vm.runInContext(fs.readFileSync(path.join(JS, 'ingredient-search.js'), 'utf8'), ctx);
    return vm.runInContext('IngredientSearch', ctx);
}

test('consulta compartida conserva scope/filtros y pagina solo la lista, no las facetas', async () => {
    const urls = [];
    const client = queryClient(async url => {
        urls.push(new URL(url, 'http://localhost'));
        return { ok: true, json: async () => url.includes('/facets?') ? { success: true, data: { total: 31 } } :
            { data: [{ name: 'Alimento ficticio' }], pagination: { page: 2 } } };
    });
    const result = await client.search({ query: 'arroz integral', scope: 'catalog', source: 'usda', filters: { category: 'carbs', py: 1, form: '' }, page: 2, limit: 30 });
    assert.equal(urls[0].searchParams.get('scope'), 'catalog');
    assert.equal(urls[0].searchParams.get('search'), 'arroz integral');
    assert.equal(urls[0].searchParams.get('source'), 'usda');
    assert.equal(urls[0].searchParams.get('category'), 'carbs');
    assert.equal(urls[0].searchParams.get('py'), '1');
    assert.equal(urls[0].searchParams.get('page'), '2');
    assert.equal(urls[1].searchParams.has('page'), false);
    assert.equal(urls[1].searchParams.has('limit'), false);
    assert.equal(result.facets.total, 31);
    assert.equal(result.foods[0].name, 'Alimento ficticio');
});

test('fallo de facetas no oculta una lista válida; selector sin scope conserva alimentos propios', async () => {
    const client = queryClient(async url => {
        assert.equal(new URL(url, 'http://localhost').searchParams.has('scope'), false);
        if (url.includes('/facets?')) throw new Error('sin facetas');
        return { ok: true, json: async () => ({ data: [{ name: 'Propio' }], pagination: { page: 1 } }) };
    });
    const result = await client.search();
    assert.equal(result.facets, null);
    assert.equal(result.foods[0].name, 'Propio');
});

test('errores de lista conservan el mensaje del servidor o un texto legible si no devuelve JSON', async () => {
    for (const [body, expected] of [[{ error: 'Sesión vencida' }, /Sesión vencida/], [null, /No se pudieron buscar/]]) {
        const client = queryClient(async url => ({ ok: url.includes('/facets?'), json: async () => {
            if (body === null) throw new Error('HTML');
            return body;
        } }));
        await assert.rejects(client.search(), expected);
    }
});
