// Imprimir el ciclo del paciente (4 semanas): «Esta semana» igual que hoy, «Todas» con un bloque por semana,
// la semana vacía nombrada, el recetario sin repetir recetas y la lista de compras por semana.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadPrint } = require('./print-helpers');

const ingredients = [
    { id: 'f1', name: 'Arroz', kcalPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3, fiberPer100g: 0.4 },
    { id: 'f2', name: 'Pollo', kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6, fiberPer100g: 0 }
];
const recipes = [
    { id: 'r1', name: 'Almuerzo A', category: 'lunch', instructions: 'Cocinar', ingredients: [{ ingredientId: 'f1', grams: 150 }] },
    { id: 'r2', name: 'Cena B', category: 'dinner', instructions: 'Asar', ingredients: [{ ingredientId: 'f2', grams: 120 }] }
];
const recipeItem = (day, mealType, recipeId) => ({ day, mealType, kind: 'recipe', recipeId, customLines: null });

// What the server answers for GET /api/planner?patientId=: week 1 and 2 saved, week 3 without a planner, week 4 with a loose food
const planners = [
    { id: 'p1', weekNumber: 1, meals: [], items: [recipeItem('monday', 'lunch', 'r1')], foods: {}, recipes: {} },
    { id: 'p2', weekNumber: 2, meals: [], items: [recipeItem('tuesday', 'lunch', 'r1'), recipeItem('wednesday', 'dinner', 'r2')], foods: {}, recipes: {} },
    { id: 'p4', weekNumber: 4, meals: [], items: [{ day: 'friday', mealType: 'breakfast', kind: 'food', ingredientId: 'f1', grams: 80 }], foods: { f1: ingredients[0] }, recipes: {} }
];
const server = async (method, url) => {
    if (method === 'GET' && url.startsWith('/api/planner?patientId=')) return planners;
    throw new Error(`llamada inesperada ${method} ${url}`);
};
const opts = (over = {}) => ({ calories: true, recipes: true, notes: false, shopping: true, ...over });

// Runs code in the scripts' context; async code returns its string result
async function printedCycle({ scope = 'all', screen = null, options } = {}) {
    const { run } = loadPrint({ catalog: { ingredients, recipes }, server });
    run(`globalThis.__scope = ${JSON.stringify(scope)};`);
    return run(`(async () => {
        const weeks = await PrintCycle.load('p-ana', ${screen ? JSON.stringify(screen) : 'null'});
        return PrintPlan.doc({ week: {}, items: [], patient: null, cycle: { weeks, current: 1, unsaved: false } })
            .build({ ...${JSON.stringify(options ?? opts())}, scope: __scope }).html;
    })()`);
}

test('la carga trae las cuatro semanas, con la vacía marcada como sin planner', async () => {
    const { run } = loadPrint({ catalog: { ingredients, recipes }, server });
    const weeks = JSON.parse(await run(`(async () => JSON.stringify(await PrintCycle.load('p-ana', null)))()`));
    assert.deepEqual(weeks.map(w => w.number), [1, 2, 3, 4]);
    assert.deepEqual(weeks.map(w => w.found), [true, true, false, true]);
    assert.equal(weeks[1].items.length, 2);
});

test('«Todas»: un bloque por semana en orden, la vacía se nombra y no lleva lista', async () => {
    const html = await printedCycle();
    const at = (text) => html.indexOf(text);
    assert.ok(at('>Semana 1<') > 0, 'semana 1 con su título');
    assert.ok(at('>Semana 1<') < at('>Semana 2<'));
    assert.ok(at('>Semana 2<') < at('Semana 3: sin comidas indicadas'));
    assert.ok(at('Semana 3: sin comidas indicadas') < at('>Semana 4<'));
    assert.equal(html.includes('>Semana 3<'), false, 'la semana vacía no tiene título de bloque');
    assert.ok(html.includes('pdoc__section--break'), 'salto de página entre semanas');
});

test('«Todas»: la primera semana empieza debajo del encabezado, sin salto de página', async () => {
    const html = await printedCycle();
    assert.ok(html.includes('<section class="pdoc__section pdoc-cycle-week"><h2>Semana 1</h2>'), 'sin salto antes de la semana 1');
    assert.ok(html.includes('<section class="pdoc__section pdoc__section--break pdoc-cycle-week"><h2>Semana 2</h2>'), 'salto antes de la semana 2');
});

test('«Todas»: el encabezado del paciente va una sola vez', async () => {
    const html = await printedCycle();
    assert.equal(html.split('<h1>').length - 1, 1);
});

test('«Todas»: calorías y promedio diario por semana, con comidas', async () => {
    const html = await printedCycle();
    assert.equal(html.split('Promedio diario').length - 1, 3, 'semanas 1, 2 y 4 tienen promedio; la 3 no');
});

test('«Todas»: el recetario no repite recetas aunque estén en varias semanas', async () => {
    const html = await printedCycle({ options: opts({ shopping: false }) });
    assert.equal(html.split('pdoc-recipe__name').length - 1, 2, 'Almuerzo A (semanas 1 y 2) y Cena B, una vez cada una');
    assert.equal(html.split('Almuerzo A').length - 1, 3, 'en el plan de la semana 1, en el de la 2 y una vez en el recetario');
});

test('«Todas»: la lista de compras sale por semana, sin la semana vacía', async () => {
    const html = await printedCycle({ options: opts({ recipes: false }) });
    assert.ok(html.includes('Lista de compras · Semana 1'));
    assert.ok(html.includes('Lista de compras · Semana 2'));
    assert.ok(html.includes('Lista de compras · Semana 4'));
    assert.equal(html.includes('Lista de compras · Semana 3'), false);
});

test('«Esta semana» da lo mismo que el plan de una semana sin ciclo', async () => {
    const { run } = loadPrint({ catalog: { ingredients, recipes }, server });
    const week = { monday: { lunch: 'r1' } };
    const items = [recipeItem('monday', 'lunch', 'r1'), { day: 'wednesday', mealType: 'breakfast', kind: 'food', ingredientId: 'f1', grams: 80 }];
    run(`globalThis.__w = ${JSON.stringify(week)}; globalThis.__i = ${JSON.stringify(items)}; globalThis.__o = ${JSON.stringify(opts())};`);
    const plain = run(`PrintPlan.doc({ week: __w, items: __i, patient: null }).build(__o).html`);
    const cycle = run(`PrintPlan.doc({ week: __w, items: __i, patient: null, cycle: { weeks: [], current: 1, unsaved: false } })
        .build({ ...__o, scope: 'week' }).html`);
    assert.equal(cycle, plain);
});

test('la semana en pantalla reemplaza a la guardada y se imprime como está', async () => {
    const screen = { number: 1, week: {}, items: [recipeItem('sunday', 'dinner', 'r2')], onPatient: true };
    const { run } = loadPrint({ catalog: { ingredients, recipes }, server });
    const sundayDinner = await run(`(async () => {
        const weeks = await PrintCycle.load('p-ana', ${JSON.stringify(screen)});
        return JSON.stringify(weeks[0].items.map(i => i.day + ' ' + i.mealType));
    })()`);
    assert.deepEqual(JSON.parse(sundayDinner), ['sunday dinner']);
});

test('una plantilla en pantalla no pisa la semana guardada', async () => {
    // The week on screen is a template: week 1 keeps what the patient has saved (monday lunch)
    const screen = { number: 1, week: {}, items: [recipeItem('sunday', 'dinner', 'r2')], onPatient: false };
    const { run } = loadPrint({ catalog: { ingredients, recipes }, server });
    const days = await run(`(async () => {
        const weeks = await PrintCycle.load('p-ana', ${JSON.stringify(screen)});
        return JSON.stringify(weeks[0].items.map(i => i.day + ' ' + i.mealType));
    })()`);
    assert.deepEqual(JSON.parse(days), ['monday lunch']);
});

test('con una sola semana no se ofrece «Todas»', async () => {
    const { run } = loadPrint({ catalog: { ingredients, recipes }, server });
    assert.equal(run(`PrintCycle.hasCycle([{}])`), false);
    assert.equal(run(`PrintCycle.hasCycle([{}, {}])`), true);
});
