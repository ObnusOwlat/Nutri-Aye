// Carga y guardado de la semana con listas (3b-2a, revisión de Codex del PR 94).
// Cargar no reescribe la lista; guardar sin editar devuelve los mismos elementos; lo que la copia del navegador no
// tiene (alimento suelto, receta o alimento desactivados, ingredientes propios) sigue mostrándose con los valores del servidor.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function estado() {
    const puts = [];
    const S = {
        DAYS: ['monday', 'tuesday'], VALID_MEAL_TYPES: ['lunch', 'dinner'],
        _data: { dietTemplates: [], recipes: [], ingredients: [] },
        _find: (list, id) => S._data[list].find(x => x.id === id) || null,
        _put() {}, _replaceAll() {}, _onLoad() {}, _today: () => '2026-11-04',
        emit() {}, subscribe() {},
        // The copy of the browser does not have the retired or the foods used only in meals
        getRecipe: () => null, getIngredient: () => null,
        _api: async (method, url, body) => { if (method === 'PUT' && url.startsWith('/api/planner/')) puts.push(body); return { id: 'pl1' }; },
        addPatientPlan: async () => ({})
    };
    const context = vm.createContext({ State: S, console, window: { addEventListener() {} } });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/public/js/state/meal-totals.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/public/js/state/planner-format.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/public/js/state/planner.js'), 'utf8'), context);
    return { P: vm.runInContext('State', context), puts };
}

// What the server sends for a Monday lunch: two recipes and a food, in that order, and the recipe mirror
const cargado = () => ({
    items: [
        { id: 'a', day: 'monday', mealType: 'lunch', position: 1, kind: 'recipe', recipeId: 'R1', recipeName: 'Arroz', ingredientId: null, grams: null, customLines: null },
        { id: 'b', day: 'monday', mealType: 'lunch', position: 2, kind: 'recipe', recipeId: 'R2', recipeName: 'Pollo', ingredientId: null, grams: null, customLines: null },
        { id: 'c', day: 'monday', mealType: 'lunch', position: 3, kind: 'food', recipeId: null, recipeName: null, ingredientId: 'F', ingredientName: 'Pan', grams: 50, customLines: null }
    ],
    foods: { F: { id: 'F', name: 'Pan', kcalPer100g: 100, proteinPer100g: 0, carbsPer100g: 0, fatPer100g: 0 } },
    recipes: { R1: { calories: 100, protein: 0, carbs: 0, fat: 0 }, R2: { calories: 200, protein: 0, carbs: 0, fat: 0 } }
});
const semana = () => ({ monday: { lunch: 'R1' } });   // the mirror: the first recipe of the meal

// Wire shape of the elements, as the server stores them (the save sends the same fields)
const forma = (i) => ({ day: i.day, mealType: i.mealType, kind: i.kind, recipeId: i.recipeId ?? null, ingredientId: i.ingredientId ?? null, grams: i.grams ?? null, customLines: i.customLines ?? null });

test('cargar la semana no reescribe la lista: el lunes al almuerzo sigue con sus tres elementos y 350 kcal', () => {
    const { P } = estado();
    P.setWeekPlan(semana(), 'p1', null, cargado());
    assert.deepEqual(P.getMealItems('monday', 'lunch').map(i => i.id), ['a', 'b', 'c']);
    assert.equal(P.getDailyCalories('monday'), 350);
});

test('lo que la copia no tiene (alimento suelto, receta desactivada) se muestra con los valores del servidor', () => {
    const { P } = estado();
    P.setWeekPlan(semana(), 'p1', null, cargado());
    assert.equal(P.foodName('F'), 'Pan');
    assert.equal(P.recipeName('R2'), undefined, 'una receta que no está en la copia no tiene nombre de copia');
    assert.equal(P.getMealItems('monday', 'lunch').find(i => i.id === 'c').ingredientName, 'Pan');
});

test('guardar sin editar envía los mismos elementos, en el mismo orden', async () => {
    const { P, puts } = estado();
    P.setWeekPlan(semana(), 'p1', null, cargado());
    await P.savePlannerToPatient('p1', P.getWeekPlan(), 2000);
    const enviados = puts[0].items.map(({ day, mealType, kind, recipeId, ingredientId, grams, customLines }) => ({ day, mealType, kind, recipeId, ingredientId, grams, customLines }));
    assert.deepEqual(enviados, cargado().items.map(forma));
});

test('al cambiar la receta de la comida, la primera receta se reemplaza y el resto de la comida queda', () => {
    const { P } = estado();
    P.setWeekPlan(semana(), 'p1', null, cargado());
    P.assignMeal('monday', 'lunch', 'R3');
    assert.deepEqual(P.getMealItems('monday', 'lunch').map(i => [i.kind, i.recipeId ?? i.ingredientId]), [['recipe', 'R3'], ['recipe', 'R2'], ['food', 'F']]);
});

test('× quita la comida completa, alimentos incluidos; Vaciar semana vacía también las listas', () => {
    const { P } = estado();
    P.setWeekPlan(semana(), 'p1', null, cargado());
    P.removeMeal('monday', 'lunch');
    assert.equal(P.getMealItems('monday', 'lunch').length, 0);
    P.setWeekPlan(semana(), 'p1', null, cargado());
    P.clearWeekPlan();
    assert.equal(P.getMealItems('monday', 'lunch').length, 0);
});
