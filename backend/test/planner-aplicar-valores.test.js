// R100-02 (revisión de #101): al aplicar un día o una semana desde el panel, los alimentos que la plantilla usa y el
// catálogo cargado no tiene piden sus valores al servidor. Camino común: PlannerFormat.applyTemplateDays.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FILE = path.join(__dirname, '..', '..', 'frontend', 'public', 'js', 'state', 'planner-format.js');
const MEALS = ['breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'snack', 'dinner'];
const plano = (x) => JSON.parse(JSON.stringify(x));
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function load() {
    const ctx = { setTimeout, clearTimeout };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(FILE, 'utf8'), ctx, { filename: 'planner-format.js' });
    return vm.runInContext('PlannerFormat', ctx);
}

// Pantalla simulada: catálogo cargado, semana con sus listas, y los pedidos al servidor
function screen(F, { catalog = [], server = {} } = {}) {
    const known = new Map(catalog.map(f => [f.id, f]));
    const writes = [];
    const requests = [];
    let refreshed = 0;
    const deps = {
        meals: MEALS,
        current: () => Object.fromEntries(MEALS.map(m => [m, []])),
        write: (day, meal, list) => writes.push([day, meal, plano(list)]),
        loadValues: (elements) => F.loadFoodValues(F.missingFoods(elements, id => known.get(id) || null), {
            api: async (method, url) => { requests.push(url); if (server[url]) return server[url]; throw new Error('no existe'); },
            cache: (food) => known.set(food.id, food),
            done: () => { refreshed++; }
        })
    };
    return { deps, writes, requests, known, refreshed: () => refreshed };
}

const usdaElement = { kind: 'food', recipeId: null, ingredientId: 'queso-usda', grams: 40, customLines: null, day: 'tuesday', mealType: 'snack' };

test('R100-02: aplicar un día desde el panel pide los valores del alimento que el catálogo no tiene', async () => {
    const F = load();
    const s = screen(F, { server: { '/api/ingredients/queso-usda': { id: 'queso-usda', name: 'Queso (USDA)', kcalPer100g: 300 } } });
    F.applyTemplateDays({ tuesday: [usdaElement] }, { ...s.deps, replace: false, clearAbsent: false });
    await settle();
    assert.deepEqual(s.requests, ['/api/ingredients/queso-usda'], 'se pide el alimento');
    assert.equal(s.known.get('queso-usda')?.kcalPer100g, 300, 'queda con sus valores');
    assert.equal(s.refreshed(), 1, 'la semana se vuelve a dibujar cuando llegan');
    assert.deepEqual(s.writes.map(([d, m]) => [d, m]), [['tuesday', 'snack']], 'el alimento se aplica igual');
});

test('R100-02: aplicar una semana pide cada alimento una sola vez, aunque aparezca en varios días', async () => {
    const F = load();
    const s = screen(F, { server: { '/api/ingredients/queso-usda': { id: 'queso-usda', name: 'Queso (USDA)', kcalPer100g: 300 } } });
    const monday = { ...usdaElement, day: 'monday', mealType: 'lunch' };
    F.applyTemplateDays({ monday: [monday], tuesday: [usdaElement] }, { ...s.deps, replace: true, clearAbsent: true });
    await settle();
    assert.deepEqual(s.requests, ['/api/ingredients/queso-usda']);
});

test('R100-02: un alimento que el catálogo ya tiene no se vuelve a pedir', async () => {
    const F = load();
    const s = screen(F, { catalog: [{ id: 'queso-usda', name: 'Queso', kcalPer100g: 300 }] });
    F.applyTemplateDays({ tuesday: [usdaElement] }, { ...s.deps, replace: false, clearAbsent: false });
    await settle();
    assert.deepEqual(s.requests, []);
    assert.equal(s.refreshed(), 0);
});

test('R100-02: si el servidor no responde, el día se aplica igual y nada se rompe', async () => {
    const F = load();
    const s = screen(F, { server: {} });
    F.applyTemplateDays({ tuesday: [usdaElement] }, { ...s.deps, replace: false, clearAbsent: false });
    await settle();
    assert.equal(s.writes.length, 1, 'la comida se escribe sin esperar a los valores');
    assert.equal(s.known.get('queso-usda'), undefined);
});
