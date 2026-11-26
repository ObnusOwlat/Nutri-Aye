// 3b-2c: planes del paciente con listas. Carga state/planner-format.js en un contexto aislado y prueba las funciones puras.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FILE = path.join(__dirname, '..', '..', 'frontend', 'public', 'js', 'state', 'planner-format.js');
const DAYS = ['monday', 'tuesday'];
const MEALS = ['lunch', 'dinner'];

function loadFormat() {
    const ctx = {};
    vm.runInNewContext(fs.readFileSync(FILE, 'utf8') + '\nglobalThis.PF = PlannerFormat;', ctx);
    return ctx.PF;
}
const PF = loadFormat();
// Objects made inside the vm context have another prototype: compare them as plain JSON
const plano = (x) => JSON.parse(JSON.stringify(x));
const rec = (day, meal, recipeId, customLines = null) => ({ day, mealType: meal, kind: 'recipe', recipeId, ingredientId: null, grams: null, customLines });
const food = (day, meal, ingredientId, grams) => ({ day, mealType: meal, kind: 'food', recipeId: null, ingredientId, grams, customLines: null });

test('planElements lee los items del servidor y, sin ellos, una semana de una receta por comida', () => {
    const items = [rec('monday', 'lunch', 'r1')];
    assert.equal(PF.planElements({ items, weekPlan: { monday: { dinner: 'r9' } } }, DAYS, MEALS), items);
    const old = PF.planElements({ weekPlan: { monday: { dinner: 'r9' } } }, DAYS, MEALS);
    assert.deepEqual(old.map(e => [e.day, e.mealType, e.recipeId]), [['monday', 'dinner', 'r9']]);
    assert.deepEqual(PF.planElements({}, DAYS, MEALS), []);
});

test('replaceMealRecipe cambia solo la primera receta de la comida y conserva sus alimentos', () => {
    const items = [rec('monday', 'lunch', 'r1'), food('monday', 'lunch', 'manzana', 150), rec('monday', 'dinner', 'r2')];
    const out = PF.replaceMealRecipe(items, 'monday', 'lunch', 'r7');
    assert.deepEqual(out.map(e => [e.mealType, e.kind, e.recipeId ?? e.ingredientId]),
        [['lunch', 'recipe', 'r7'], ['lunch', 'food', 'manzana'], ['dinner', 'recipe', 'r2']]);
    assert.equal(items[0].recipeId, 'r1', 'no modifica la lista original');
});

test('replaceMealRecipe con null quita la primera receta; el alimento queda', () => {
    const items = [rec('monday', 'lunch', 'r1'), food('monday', 'lunch', 'manzana', 150)];
    const out = PF.replaceMealRecipe(items, 'monday', 'lunch', null);
    assert.deepEqual(out.map(e => e.kind), ['food']);
});

test('replaceMealRecipe agrega la receta al frente de una comida vacía', () => {
    const items = [food('monday', 'dinner', 'manzana', 100)];
    const out = plano(PF.replaceMealRecipe(items, 'monday', 'lunch', 'r3'));
    assert.deepEqual(out.map(e => [e.mealType, e.kind]), [['lunch', 'recipe'], ['dinner', 'food']]);
    assert.deepEqual(PF.replaceMealRecipe([], 'monday', 'lunch', null), []);
});

test('replaceMealRecipe con la misma receta no cambia nada y conserva sus líneas propias', () => {
    const lines = [{ ingredientId: 'arroz', grams: 80 }];
    const items = [rec('monday', 'lunch', 'r1', lines)];
    const out = PF.replaceMealRecipe(items, 'monday', 'lunch', 'r1');
    assert.deepEqual(out[0].customLines, lines);
});

test('planWeekPayload deja solo los campos que el servidor acepta (sin líneas en los alimentos)', () => {
    const items = [{ ...rec('monday', 'lunch', 'r1', [{ ingredientId: 'a', grams: 10 }]), recipeName: 'X', id: 'x1' },
        { ...food('monday', 'lunch', 'manzana', 150), ingredientName: 'Manzana', position: 2 }];
    const payload = plano(PF.planWeekPayload(items));
    assert.deepEqual(payload[0], { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: 'r1', ingredientId: null, grams: null, customLines: [{ ingredientId: 'a', grams: 10 }] });
    assert.deepEqual(payload[1], { day: 'monday', mealType: 'lunch', kind: 'food', recipeId: null, ingredientId: 'manzana', grams: 150, customLines: null });
});
