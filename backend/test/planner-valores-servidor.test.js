// La semana trae, con cada elemento, los valores de sus alimentos y recetas desde el servidor (3b-2a, R94-02):
// un alimento suelto, un ingrediente propio o una receta desactivados siguen mostrándose y sumando lo guardado.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, createIngredient, createPatient, createRecipe } = require('./helpers');
const { planner } = require('./planner-items-helpers');

test('la semana trae los valores de un alimento suelto y de una receta aunque estén desactivados', async () => {
    const p = await createPatient();
    const pl = await planner(p.id);
    const pan = await createIngredient({ name: 'Pan ficticio', kcalPer100g: 100 });
    const linea = await createIngredient({ name: 'Aceite ficticio', kcalPer100g: 900 });
    const receta = await createRecipe((await createIngredient({ name: 'Mandioca ficticia', kcalPer100g: 52 })).id, { name: 'Receta retirada' });

    await api().put(`/api/planner/${pl.id}`).send({ items: [
        { day: 'monday', mealType: 'lunch', kind: 'food', ingredientId: pan.id, grams: 50 },
        { day: 'monday', mealType: 'dinner', kind: 'recipe', recipeId: receta.id, customLines: [{ ingredientId: linea.id, grams: 10 }] }
    ] });
    // Se desactivan después de guardar: siguen en la semana
    assert.equal((await api().delete(`/api/ingredients/${pan.id}`)).status, 200);
    assert.equal((await api().delete(`/api/ingredients/${linea.id}`)).status, 200);
    assert.equal((await api().delete(`/api/recipes/${receta.id}`)).status, 200);

    const semana = (await api().get(`/api/planner?patientId=${p.id}`)).body.data[0];
    assert.equal(semana.items.length, 2, 'los dos elementos siguen');
    assert.equal(semana.foods[pan.id].name, 'Pan ficticio', 'el nombre del alimento suelto llega aunque esté desactivado');
    assert.equal(semana.foods[pan.id].kcalPer100g, 100);
    assert.equal(semana.foods[linea.id].kcalPer100g, 900, 'también el alimento de los ingredientes propios');
    // The helper makes the recipe with 200 g: 200 g x 52 kcal/100 g = 104 kcal
    assert.equal(semana.recipes[receta.id].calories, 104, 'la receta desactivada llega con su nutrición');
});
