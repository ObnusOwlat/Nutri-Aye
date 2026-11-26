const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ShoppingList = require('../../frontend/public/js/shopping-list');

const scripts = path.join(__dirname, '../../frontend/public/js');
const days = ['monday', 'tuesday'];
const mealTypes = ['breakfast', 'lunch'];
const ingredients = [
    { id: 'rice', name: 'Arroz', subgroup: 'cereals', packageAmount: 500, packageUnit: 'g', brand: 'Prueba OFF' },
    { id: 'milk', name: 'Leche', category: 'dairy', packageAmount: 1000, packageUnit: 'mL' },
    { id: 'oil', name: 'Aceite', category: 'fats', packageAmount: 250, packageUnit: 'mL' },
    { id: 'onion', name: 'Cebolla', subgroup: 'vegetables' }
];
const recipes = [
    { id: 'r1', ingredients: [{ ingredientId: 'rice', grams: '300' }, { ingredientId: 'milk', grams: 600 }] },
    { id: 'r2', ingredients: [
        { ingredientId: 'rice', grams: 50 }, { ingredientId: 'oil', grams: 125 },
        { ingredientId: 'onion', grams: 30 }, { ingredientId: 'missing', grams: 'no es número' }
    ] }
];
const week = {
    monday: { breakfast: 'r1', lunch: 'r2' },
    tuesday: { breakfast: 'r1', lunch: 'receta-inexistente' },
    ignored: { breakfast: 'r1' }
};
const input = { week, recipes, ingredients, days, mealTypes };

// Reference: the original print-shopping totals loop, with its State lookups.
function legacyBuild(data) {
    const State = {
        DAYS: data.days, VALID_MEAL_TYPES: data.mealTypes,
        getRecipe: id => data.recipes.find(recipe => recipe.id === id),
        getIngredient: id => data.ingredients.find(food => food.id === id)
    };
    const grams = new Map();
    for (const day of State.DAYS) for (const type of State.VALID_MEAL_TYPES) {
        const recipe = data.week?.[day]?.[type] && State.getRecipe(data.week[day][type]);
        for (const ri of recipe?.ingredients || []) grams.set(ri.ingredientId, (grams.get(ri.ingredientId) || 0) + (Number(ri.grams) || 0));
    }
    return [...grams].map(([ingredientId, total]) => ({
        ingredientId, grams: total, food: State.getIngredient(ingredientId) || null
    }));
}

function printWith(build = ShoppingList.build, catalog = { recipes, ingredients }) {
    const labels = { foodSubgroup: { cereals: 'Cereales', vegetables: 'Verduras' }, ingredientCategory: { dairy: 'Lácteos', fats: 'Aceites' } };
    const context = vm.createContext({
        ShoppingList: { ...ShoppingList, build },
        State: { DAYS: days, VALID_MEAL_TYPES: mealTypes, labels, getRecipes: () => catalog.recipes, getIngredients: () => catalog.ingredients },
        Print: { foodName: name => name },
        UI: {
            escapeHtml: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;'),
            formatNumber: value => String(value),
            formatDecimal: (value, digits) => value.toFixed(digits).replace('.', ','),
            label: (type, key) => labels[type]?.[key] || key
        }
    });
    vm.runInContext(fs.readFileSync(path.join(scripts, 'print-shopping.js'), 'utf8'), context);
    return vm.runInContext('PrintShopping', context);
}

test('shopping: paridad con la suma anterior y la impresión, sin mutar entradas', () => {
    const before = structuredClone(input);
    assert.deepEqual(ShoppingList.build(input), legacyBuild(input));
    assert.deepEqual(ShoppingList.build(input).map(row => [row.ingredientId, row.grams]), [
        ['rice', 650], ['milk', 1200], ['oil', 125], ['onion', 30], ['missing', 0]
    ]);
    assert.equal(printWith().section(week), printWith(legacyBuild).section(week));
    assert.deepEqual(input, before);
});

test('shopping: envases OFF se redondean hacia arriba y mantienen marca y gramos', () => {
    const html = printWith().section(week);
    assert.ok(html.includes('2 × 500 g'));
    assert.ok(html.includes('<strong>Prueba OFF</strong> Arroz'));
    assert.ok(html.includes('(650 g)'));
    assert.ok(html.includes('Alimento no disponible'));
});

test('shopping: agrupado impreso conserva orden, nombres, envases y categoría cuando no hay subgrupo', () => {
    const catalog = {
        ingredients: [...ingredients, { id: 'corn', name: 'Almidón', subgroup: 'cereals' }],
        recipes: recipes.map(recipe => recipe.id === 'r2'
            ? { ...recipe, ingredients: [...recipe.ingredients, { ingredientId: 'corn', grams: 100 }] }
            : recipe)
    };
    const print = printWith(ShoppingList.build, catalog);
    // Independent expectations: comparing two renders that share groups() would miss a grouping regression.
    const expected = [
        { name: 'Cereales', items: [
            { name: 'Almidón', brand: null, grams: 100, packs: null },
            { name: 'Arroz', brand: 'Prueba OFF', grams: 650, packs: '2 × 500 g' }
        ] },
        { name: 'Verduras', items: [{ name: 'Cebolla', brand: null, grams: 30, packs: null }] },
        { name: 'Lácteos', items: [{ name: 'Leche', brand: null, grams: 1200, packs: '2 × 1 L' }] },
        { name: 'Aceites', items: [{ name: 'Aceite', brand: null, grams: 125, packs: '1 × 250 mL' }] },
        { name: 'Otros', items: [{ name: 'Alimento no disponible', brand: null, grams: 0, packs: null }] }
    ];
    // VM objects have a different prototype; compare their serializable data.
    assert.deepEqual(JSON.parse(JSON.stringify(print.groups(week))), expected);
    const html = print.section(week);
    const headings = [...html.matchAll(/<h3>([^<]+)<\/h3>/g)].map(match => match[1]);
    assert.deepEqual(headings, expected.map(group => group.name));
    assert.ok(html.indexOf('Almidón') < html.indexOf('Arroz'), 'los alimentos se imprimen en orden alfabético dentro del grupo');
});

test('shopping: envases mL conservan el comportamiento anterior, con conversión a L', () => {
    const html = printWith().section(week);
    assert.ok(html.includes('2 × 1 L'));
    assert.ok(html.includes('1 × 250 mL'));
    // Preserves the existing print contract: quantities are grams, not a new density conversion.
    assert.ok(html.includes('(1,2 kg)'));
});

test('shopping: semana vacía o ausente no genera compras', () => {
    assert.deepEqual(ShoppingList.build({ ...input, week: {} }), []);
    assert.deepEqual(ShoppingList.build({ ...input, week: undefined }), []);
    assert.equal(printWith().section({}), printWith(legacyBuild).section({}));
    assert.ok(printWith().section({}).includes('<div class="pdoc-shopping"></div>'));
});

test('shopping: el mismo archivo expone window.ShoppingList sin CommonJS ni State', () => {
    const context = vm.createContext({ window: {} });
    vm.runInContext(fs.readFileSync(path.join(scripts, 'shopping-list.js'), 'utf8'), context);
    assert.equal(typeof context.window.ShoppingList.build, 'function');
    assert.equal(JSON.stringify(context.window.ShoppingList.build(input)), JSON.stringify(ShoppingList.build(input)));
});

// ---------- the shared grouping: the printed list and the portal's list are the same calculation ----------

const { groupShopping, packText, displayName } = require('../../frontend/public/js/shopping-list');

test('shopping: el agrupado sigue el orden de los subgrupos, las categorías y "Otros" al final', () => {
    const labels = {
        foodSubgroup: { cereals: 'Cereales', vegetables: 'Verduras' },
        ingredientCategory: { dairy: 'Lácteos', fats: 'Grasas' }
    };
    const totals = [
        { food: { name: 'Cebolla, (crudo)', subgroup: 'vegetables' }, grams: 30 },
        { food: { name: 'Arroz', subgroup: 'cereals', packageAmount: 500, packageUnit: 'g' }, grams: 300 },
        { food: { name: 'Leche', category: 'dairy', packageAmount: 1000, packageUnit: 'mL' }, grams: 600 },
        { food: { name: 'Mantequilla', subgroup: 'other', category: 'fats' }, grams: 10 },
        { food: null, grams: 5 }
    ];
    const groups = groupShopping(totals, labels);
    assert.deepEqual(groups.map(g => g.name), ['Cereales', 'Verduras', 'Lácteos', 'Grasas', 'Otros']);
    assert.equal(groups[0].items[0].name, 'Arroz');
    assert.deepEqual(groups[0].items[0].pack, { count: 1, size: 500, unit: 'g' });
    assert.deepEqual(groups[2].items[0].pack, { count: 1, size: 1000, unit: 'mL' }, 'un litro cubre 600 mL');
    assert.equal(groups[1].items[0].name, 'Cebolla', 'el nombre sin el texto entre paréntesis y las comas sobrantes');
    assert.equal(groups[4].items[0].name, 'Alimento no disponible');
});

test('shopping: un subgrupo sin etiqueta va después de los conocidos y antes de "Otros"', () => {
    const labels = { foodSubgroup: { cereals: 'Cereales' }, ingredientCategory: { dairy: 'Lácteos' } };
    const totals = [
        { food: { name: 'Nuevo', subgroup: 'recien_creado' }, grams: 10 },
        { food: { name: 'Leche', category: 'dairy' }, grams: 10 },
        { food: { name: 'Arroz', subgroup: 'cereals' }, grams: 10 }
    ];
    assert.deepEqual(groupShopping(totals, labels).map(g => g.name), ['Cereales', 'Recien creado', 'Lácteos']);
});

test('shopping: "Otros" queda último aunque su alimento se haya usado antes que las categorías', () => {
    const labels = { ingredientCategory: { dairy: 'Lácteos', fats: 'Grasas' } };
    const totals = [
        { food: null, grams: 5 },
        { food: { name: 'Leche', category: 'dairy' }, grams: 10 },
        { food: { name: 'Mantequilla', category: 'fats' }, grams: 10 }
    ];
    assert.deepEqual(groupShopping(totals, labels).map(g => g.name), ['Lácteos', 'Grasas', 'Otros']);
});

test('shopping: el texto del envase lo da el mismo cálculo, con la coma o el punto que pida quien lo muestra', () => {
    const comma = (n, d) => n.toFixed(d).replace('.', ',');
    assert.equal(packText({ count: 2, size: 1000, unit: 'g' }, comma), '2 × 1 kg');
    assert.equal(packText({ count: 3, size: 500, unit: 'g' }, comma), '3 × 500 g');
    assert.equal(packText({ count: 1, size: 1500, unit: 'mL' }, comma), '1 × 1,50 L', 'igual que la impresión de antes');
    assert.equal(displayName('Pollo, , entero (sin piel) ,'), 'Pollo, entero');
});
