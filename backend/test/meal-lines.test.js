// Editor de la comida (3b-2b): los ingredientes de una receta dentro del plan. Función pura: custom_lines es una copia
// del paciente; nunca toca la receta general, que sigue en sus ingredientes del catálogo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const load = () => {
    const sandbox = vm.createContext({});
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/public/js/state/meal-lines.js'), 'utf8'), sandbox);
    return vm.runInContext('MealLines', sandbox);
};
const plano = (x) => JSON.parse(JSON.stringify(x));

const receta = () => ({ id: 'r1', name: 'Ensalada', ingredients: [
    { ingredientId: 'pollo', ingredientName: 'Pollo', grams: 100 },
    { ingredientId: 'lechuga', ingredientName: 'Lechuga', grams: 50 }
] });

test('sin ingredientes propios, la comida usa los de la receta', () => {
    const M = load();
    assert.deepEqual(plano(M.linesOf({ kind: 'recipe', recipeId: 'r1', customLines: null }, receta())),
        [{ ingredientId: 'pollo', grams: 100 }, { ingredientId: 'lechuga', grams: 50 }]);
});

test('con ingredientes propios, se usan esos y no los de la receta', () => {
    const M = load();
    const el = { kind: 'recipe', recipeId: 'r1', customLines: [{ ingredientId: 'pollo', grams: 150 }] };
    assert.deepEqual(plano(M.linesOf(el, receta())), [{ ingredientId: 'pollo', grams: 150 }]);
});

test('cambiar gramos crea una copia: la receta y el elemento original no cambian', () => {
    const M = load();
    const r = receta();
    const el = { kind: 'recipe', recipeId: 'r1', customLines: null, day: 'monday', mealType: 'lunch' };
    const next = M.withLines(el, [{ ingredientId: 'pollo', grams: 130 }, { ingredientId: 'lechuga', grams: 50 }], r);
    assert.equal(next.customLines.length, 2);
    assert.equal(next.customLines[0].grams, 130);
    assert.equal(el.customLines, null, 'el elemento original no se toca');
    assert.equal(r.ingredients[0].grams, 100, 'la receta no cambia');
    assert.equal(next.day, 'monday');
});

test('si las líneas quedan iguales a las de la receta, no se guarda una copia', () => {
    const M = load();
    const el = { kind: 'recipe', recipeId: 'r1', customLines: [{ ingredientId: 'pollo', grams: 90 }] };
    const back = M.withLines(el, [{ ingredientId: 'pollo', grams: 100 }, { ingredientId: 'lechuga', grams: 50 }], receta());
    assert.equal(back.customLines, null);
});

test('agregar un ingrediente conserva los de la receta y suma el nuevo', () => {
    const M = load();
    const el = { kind: 'recipe', recipeId: 'r1', customLines: null };
    const next = M.addLine(el, receta(), 'aceite', 10);
    assert.deepEqual(plano(next.customLines.map(l => l.ingredientId)), ['pollo', 'lechuga', 'aceite']);
    assert.equal(receta().ingredients.length, 2);
});

test('gramos inválidos: 0, negativo, texto o más de 5000 se rechazan', () => {
    const M = load();
    for (const bad of [0, -5, 'abc', 5001, null, undefined]) assert.equal(M.checkGrams(bad), false, String(bad));
    assert.equal(M.checkGrams(1), true);
    assert.equal(M.checkGrams('250'), true);
});

test('tope de líneas: agregar una más allá de 40 se rechaza', () => {
    const M = load();
    const lines = Array.from({ length: 40 }, (_, k) => ({ ingredientId: `f${k}`, grams: 1 }));
    const el = { kind: 'recipe', recipeId: 'r1', customLines: lines };
    assert.throws(() => M.addLine(el, receta(), 'extra', 10), /40/);
});

test('restaurar: volver a los ingredientes de la receta', () => {
    const M = load();
    const el = { kind: 'recipe', recipeId: 'r1', customLines: [{ ingredientId: 'pollo', grams: 150 }] };
    assert.equal(M.restore(el).customLines, null);
});

test('quitar una línea deja las demás, sin tocar la receta', () => {
    const M = load();
    const el = { kind: 'recipe', recipeId: 'r1', customLines: null };
    const next = M.removeLine(el, receta(), 0);
    assert.deepEqual(plano(next.customLines), [{ ingredientId: 'lechuga', grams: 50 }]);
    assert.equal(receta().ingredients.length, 2);
});
