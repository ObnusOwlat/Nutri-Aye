// Recipe calories on screen and on the printed sheet must match the server without a reload.
// R10-01: editing a food recalculates the recipes that use it (the Recetario read the old kcal).
// R10-02: deactivating a food keeps the recipes' calories (the server still counts the food).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS = path.join(__dirname, '../../frontend/public/js');

// Bootstrap of one food (100 kcal/100 g) and one recipe with 200 g of it (server says 200 kcal)
const bootstrap = () => ({
    ingredients: [{ id: 'arroz', name: 'Arroz', kcalPer100g: 100 }],
    recipes: [{
        id: 'ensalada', name: 'Ensalada', category: 'almuerzo', ingredients: [{ ingredientId: 'arroz', ingredientName: 'Arroz', grams: 200 }],
        nutrition: { calories: 200, protein: 0, carbs: 0, fat: 0 }
    }],
    patients: [], patientMetrics: [], patientConditions: [], patientPlans: [], patientProgress: [], dietTemplates: []
});

// Fresh browser context: the app loads what the server sends in /api/bootstrap
async function openState(answer, boot) {
    const context = vm.createContext({
        console,
        document: { addEventListener() {} },
        StateConstants: { MEAL_LABELS: {}, DAY_LABELS: {}, DAYS: [], VALID_MEAL_TYPES: [] },
        Auth: { ready: new Promise(() => {}) },
        UI: { toastError() {} },
        fetch: async (url, opts = {}) => {
            const body = opts.body ? JSON.parse(opts.body) : undefined;
            let data;
            if (url === '/api/labels') data = {};
            else if (url === '/api/bootstrap') data = boot();
            else data = await answer(opts.method || 'GET', url, body);
            return { ok: true, status: 200, json: async () => ({ success: true, data }) };
        }
    });
    for (const file of ['state/core.js', 'state/meal-totals.js', 'state/nutrition.js', 'state/catalog.js']) {
        vm.runInContext(fs.readFileSync(path.join(JS, file), 'utf8'), context);
    }
    const S = vm.runInContext('State', context);
    await S.load();
    return S;
}

test('editar un alimento recalcula las recetas que lo usan, sin recargar (R10-01)', async () => {
    const S = await openState(async (method, url) => {
        if (method === 'PUT' && url === '/api/ingredients/arroz') return { id: 'arroz', name: 'Arroz', kcalPer100g: 200 };
        throw new Error(`sin respuesta para ${method} ${url}`);
    }, bootstrap);
    assert.equal(S.getRecipe('ensalada').nutrition.calories, 200);

    await S.updateIngredient('arroz', { name: 'Arroz', kcalPer100g: 200 });

    assert.equal(S.getRecipe('ensalada').nutrition.calories, 400, 'la receta debe mostrar lo que da el servidor (400)');
    assert.equal(S.calculateMealNutrition('ensalada').calories, 400, 'el planificador suma lo mismo');
});

test('desactivar un alimento no quita las calorías de las recetas que lo usan (R10-02)', async () => {
    const S = await openState(async (method, url) => {
        if (method === 'DELETE' && url === '/api/ingredients/arroz') return null;
        throw new Error(`sin respuesta para ${method} ${url}`);
    }, bootstrap);

    await S.deleteIngredient('arroz');

    const recipe = S.getRecipe('ensalada');
    assert.equal(S.calculateRecipeNutrition(recipe).calories, 200, 'la impresión usa este cálculo');
    assert.equal(S.calculateMealNutrition('ensalada').calories, 200, 'el planificador suma lo mismo');
    assert.equal(S.getIngredient('arroz')?.name, 'Arroz', 'la impresión necesita el nombre del alimento');
    assert.equal(S.getIngredients().some(i => i.id === 'arroz'), false, 'la lista de alimentos no lo muestra');
});

test('desactivar un alimento y editar otro de la misma receta suma bien (R10-01 con R10-02)', async () => {
    // Receta A + B de 100 g cada una. Desactivo A y edito B a 300 kcal/100 g: el servidor da 400.
    const boot = () => ({
        ...bootstrap(),
        ingredients: [{ id: 'arroz', name: 'Arroz', kcalPer100g: 100 }, { id: 'pollo', name: 'Pollo', kcalPer100g: 100 }],
        recipes: [{
            id: 'ensalada', name: 'Ensalada', category: 'almuerzo',
            ingredients: [{ ingredientId: 'arroz', ingredientName: 'Arroz', grams: 100 }, { ingredientId: 'pollo', ingredientName: 'Pollo', grams: 100 }],
            nutrition: { calories: 200, protein: 0, carbs: 0, fat: 0 }
        }]
    });
    const S = await openState(async (method, url) => {
        if (method === 'DELETE' && url === '/api/ingredients/arroz') return null;
        if (method === 'PUT' && url === '/api/ingredients/pollo') return { id: 'pollo', name: 'Pollo', kcalPer100g: 300 };
        throw new Error(`sin respuesta para ${method} ${url}`);
    }, boot);

    await S.deleteIngredient('arroz');
    await S.updateIngredient('pollo', { name: 'Pollo', kcalPer100g: 300 });

    assert.equal(S.getRecipe('ensalada').nutrition.calories, 400, 'la pantalla debe coincidir con el servidor (400)');
    assert.equal(S.calculateRecipeNutrition(S.getRecipe('ensalada')).calories, 400, 'la impresión también');
});

test('tras recargar, con el alimento desactivado en el bootstrap, la receta suma igual (R10-02)', async () => {
    // Como LIBRARY_SQL: el alimento desactivado sigue en /api/bootstrap porque una receta visible lo usa.
    const boot = () => {
        const all = bootstrap();
        all.ingredients = [{ id: 'arroz', name: 'Arroz', kcalPer100g: 100, deactivatedAt: '2026-11-04T10:00:00Z' }];
        return all;
    };
    const S = await openState(async () => null, boot);

    assert.equal(S.calculateRecipeNutrition(S.getRecipe('ensalada')).calories, 200, 'la impresión tras recargar');
    assert.equal(S.getRecipe('ensalada').nutrition.calories, 200, 'la pantalla tras recargar');
});
