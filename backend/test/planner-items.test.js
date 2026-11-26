const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { api, db, admin, sessionFor, createIngredient, createPatient, createRecipe } = require('./helpers');
const { planner, plannerRow, mirrorRows, countValidations } = require('./planner-items-helpers');

// Parte 3b-1 (API): una comida es una lista; la API vieja sigue igual; separación, topes y espejo.

test('la API vieja (una receta por comida) sigue funcionando y el alimento de otro consultorio se omite como antes', async () => {
    const p = await createPatient();
    const pl = await planner(p.id);
    const ing = await createIngredient();
    const mine = await createRecipe(ing.id);
    const otro = sessionFor('admin');
    const ajena = await createRecipe((await createIngredient({ name: 'Ajeno ficticio' }, otro)).id, {}, otro);

    const res = await api().put(`/api/planner/${pl.id}`).send({ meals: [
        { day: 'monday', mealType: 'lunch', recipeId: mine.id },
        { day: 'monday', mealType: 'dinner', recipeId: ajena.id }
    ] });
    assert.equal(res.status, 200);
    assert.equal(res.body.skippedMeals, 1);
    const got = (await api().get(`/api/planner?patientId=${p.id}`)).body.data[0];
    assert.deepEqual(got.meals.filter(m => m.recipeId).map(m => m.recipeId), [mine.id]);
    assert.equal(got.items.length, 1, 'la receta de la API vieja también es un elemento');
});

test('una comida con receta y alimento suelto se guarda como lista y se lee en orden', async () => {
    const p = await createPatient();
    const pl = await planner(p.id);
    const ing = await createIngredient();
    const manzana = await createIngredient({ name: 'Manzana ficticia', kcalPer100g: 52 });
    const receta = await createRecipe(ing.id);

    const res = await api().put(`/api/planner/${pl.id}`).send({ items: [
        { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id },
        { day: 'monday', mealType: 'lunch', kind: 'food', ingredientId: manzana.id, grams: 150 }
    ] });
    assert.equal(res.status, 200);
    const lunch = (await api().get(`/api/planner?patientId=${p.id}`)).body.data[0].items
        .filter(i => i.day === 'monday' && i.mealType === 'lunch');
    assert.deepEqual(lunch.map(i => [i.kind, i.position]), [['recipe', 1], ['food', 2]]);
    assert.equal(lunch[1].ingredientId, manzana.id);
    assert.equal(lunch[1].grams, 150);
});

test('separación entre consultorios: receta, alimento o custom_lines ajenos se rechazan con 400', async () => {
    const p = await createPatient();
    const pl = await planner(p.id);
    const ing = await createIngredient();
    const otro = sessionFor('admin');
    const ingAjeno = await createIngredient({ name: 'Ajeno ficticio' }, otro);
    const recetaAjena = await createRecipe(ingAjeno.id, {}, otro);

    const porReceta = await api().put(`/api/planner/${pl.id}`).send({ items: [{ day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: recetaAjena.id }] });
    assert.equal(porReceta.status, 400);
    assert.match(porReceta.body.error, /no está disponible en este consultorio/);

    const porAlimento = await api().put(`/api/planner/${pl.id}`).send({ items: [{ day: 'monday', mealType: 'lunch', kind: 'food', ingredientId: ingAjeno.id, grams: 100 }] });
    assert.equal(porAlimento.status, 400);

    const mia = await createRecipe(ing.id);
    const porCustom = await api().put(`/api/planner/${pl.id}`).send({ items: [{ day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: mia.id,
        customLines: [{ ingredientId: ingAjeno.id, grams: 50 }] }] });
    assert.equal(porCustom.status, 400, 'custom_lines no tiene clave foránea: se valida aquí');
    assert.equal(plannerRow(pl.id) !== undefined, true);
});

test('una receta del catálogo común (sin consultorio) sí se acepta', async () => {
    const p = await createPatient();
    const pl = await planner(p.id);
    const ing = await createIngredient();
    const base = await createRecipe(ing.id);
    const comun = randomUUID();
    db.prepare("INSERT INTO recipes (id, org_id, name, category_id, created_at, updated_at) SELECT ?, NULL, 'Común ficticia', category_id, datetime('now'), datetime('now') FROM recipes WHERE id = ?").run(comun, base.id);

    const res = await api().put(`/api/planner/${pl.id}`).send({ items: [{ day: 'tuesday', mealType: 'lunch', kind: 'recipe', recipeId: comun }] });
    assert.equal(res.status, 200);
});

test('topes antes de validar: 421 elementos en la semana, 11 en una comida o 41 líneas: 413 sin correr zod', async () => {
    const p = await createPatient();
    const pl = await planner(p.id);
    const ing = await createIngredient();
    const receta = await createRecipe(ing.id);
    const counter = countValidations();
    try {
        const muchos = Array.from({ length: 421 }, (_, i) => ({ day: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'][i % 7], mealType: 'snack', kind: 'recipe', recipeId: receta.id }));
        const semana = await api().put(`/api/planner/${pl.id}`).send({ items: muchos });
        assert.equal(semana.status, 413);
        assert.equal(semana.body.code, 'PAYLOAD_TOO_LARGE');

        const comida = Array.from({ length: 11 }, () => ({ day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id }));
        assert.equal((await api().put(`/api/planner/${pl.id}`).send({ items: comida })).status, 413);

        const lineas = Array.from({ length: 41 }, () => ({ ingredientId: ing.id, grams: 10 }));
        const custom = await api().put(`/api/planner/${pl.id}`).send({ items: [{ day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id, customLines: lineas }] });
        assert.equal(custom.status, 413);
        assert.equal(counter.calls, 0, 'la validación no debe correr con los topes superados');
    } finally {
        counter.restore();
    }
});

test('un elemento desactivado que ya estaba en la comida no da 400; agregarlo otra vez sí', async () => {
    const p = await createPatient();
    const pl = await planner(p.id);
    const ing = await createIngredient();
    const receta = await createRecipe(ing.id);
    await api().put(`/api/planner/${pl.id}`).send({ items: [{ day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id }] });
    assert.equal((await api().delete(`/api/recipes/${receta.id}`)).status, 200);

    const igual = await api().put(`/api/planner/${pl.id}`).send({ items: [{ day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id }] });
    assert.equal(igual.status, 200, 'guardar la comida tal cual, con la receta ya desactivada, no es un error');

    const otraVez = await api().put(`/api/planner/${pl.id}`).send({ items: [
        { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id },
        { day: 'monday', mealType: 'dinner', kind: 'recipe', recipeId: receta.id }
    ] });
    assert.equal(otraVez.status, 400, 'agregar una receta desactivada sí se rechaza');
});

test('el espejo en week_planner_meals no borra filas al quitar elementos, y los lectores viejos ven la comida vacía', async () => {
    const p = await createPatient();
    const pl = await planner(p.id);
    const ing = await createIngredient();
    const receta = await createRecipe(ing.id);
    await api().put(`/api/planner/${pl.id}`).send({ meals: [{ day: 'monday', mealType: 'lunch', recipeId: receta.id }] });
    const antes = mirrorRows(pl.id).length;
    assert.ok(antes >= 1, 'la comida tiene una fila en el espejo antes de quitarla');

    await api().put(`/api/planner/${pl.id}`).send({ items: [] });

    const despues = mirrorRows(pl.id);
    assert.ok(despues.length >= antes, 'ninguna fila del espejo se borra');
    assert.ok(despues.every(r => r.recipe_id === null), 'la comida queda sin receta en el espejo');
    const got = (await api().get(`/api/planner?patientId=${p.id}`)).body.data[0];
    assert.ok(got.meals.every(m => m.recipeId === null), 'el lector viejo ve la comida vacía, sin error');
});

test('planes del paciente: se guardan con elementos y el espejo queda en patient_plan_meals', async () => {
    const p = await createPatient();
    const ing = await createIngredient();
    const manzana = await createIngredient({ name: 'Manzana ficticia', kcalPer100g: 52 });
    const receta = await createRecipe(ing.id);
    const res = await api().post(`/api/patients/${p.id}/plans`).send({ name: 'Plan ficticio', items: [
        { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id },
        { day: 'monday', mealType: 'lunch', kind: 'food', ingredientId: manzana.id, grams: 150 }
    ] });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.items.length, 2);
    assert.equal(res.body.data.weekPlan.monday.lunch, receta.id, 'el espejo de la comida es su primera receta');
    const espejo = db.prepare('SELECT recipe_id FROM patient_plan_meals WHERE patient_plan_id = ? AND day_of_week = ? AND meal_type = ?').get(res.body.data.id, 'monday', 'lunch');
    assert.equal(espejo.recipe_id, receta.id);
});

test('plantillas: con alimentos se guardan en formato 2; solo con recetas, como hoy; custom_lines no entra', async () => {
    const ing = await createIngredient();
    const manzana = await createIngredient({ name: 'Manzana ficticia', kcalPer100g: 52 });
    const receta = await createRecipe(ing.id);

    const conAlimento = await api().post('/api/diet-templates').send({ name: 'Plantilla con alimento', weekPlan: { version: 2, days: {
        monday: { lunch: [{ kind: 'recipe', recipeId: receta.id }, { kind: 'food', ingredientId: manzana.id, grams: 150 }] }
    } } });
    assert.equal(conAlimento.status, 201);
    assert.equal(conAlimento.body.data.weekPlan.version, 2);

    const soloRecetas = await api().post('/api/diet-templates').send({ name: 'Plantilla de recetas', weekPlan: { version: 2, days: {
        monday: { lunch: [{ kind: 'recipe', recipeId: receta.id }] }
    } } });
    assert.equal(soloRecetas.status, 201);
    assert.equal(soloRecetas.body.data.weekPlan.monday.lunch, receta.id, 'una receta por comida se guarda en el formato de hoy');

    const conCustom = await api().post('/api/diet-templates').send({ name: 'Con custom', weekPlan: { version: 2, days: {
        monday: { lunch: [{ kind: 'recipe', recipeId: receta.id, customLines: [{ ingredientId: manzana.id, grams: 10 }] }] }
    } } });
    assert.equal(conCustom.status, 400, 'custom_lines es del paciente: no entra en plantillas');
});

// R87-04: el formato viejo reemplaza las recetas de una comida y conserva sus alimentos (queda escrito, no es una sorpresa).
test('R87-04: formato viejo: reenviar una receta reemplaza las demás recetas de la comida y conserva los alimentos', async () => {
    const p = await createPatient();
    const pl = await planner(p.id);
    const ing = await createIngredient();
    const manzana = await createIngredient({ name: 'Manzana ficticia', kcalPer100g: 52 });
    const r1 = await createRecipe(ing.id);
    const r2 = await createRecipe(ing.id);
    await api().put(`/api/planner/${pl.id}`).send({ items: [
        { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: r1.id },
        { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: r2.id },
        { day: 'monday', mealType: 'lunch', kind: 'food', ingredientId: manzana.id, grams: 150 }
    ] });
    // El formato viejo solo puede enviar una receta por comida
    await api().put(`/api/planner/${pl.id}`).send({ meals: [{ day: 'monday', mealType: 'lunch', recipeId: r1.id }] });
    const lunch = (await api().get(`/api/planner?patientId=${p.id}`)).body.data[0].items.filter(i => i.day === 'monday' && i.mealType === 'lunch');
    assert.deepEqual(lunch.map(i => i.kind), ['recipe', 'food'], 'la segunda receta sale y el alimento se conserva');
    assert.equal(lunch[0].recipeId, r1.id);
});

// R87-07: un plan viejo (sin filas de elementos) se lee desde patient_plan_meals. Lo que ya estaba en esa comida
// no es un alimento nuevo: se conserva aunque su receta se haya desactivado después.
const { getPlan } = require('../src/repos/plans');
function legacyPlan(patientId, meals) {
    const planId = randomUUID();
    db.prepare("INSERT INTO patient_plans (id, patient_id, name, start_date) VALUES (?, ?, 'Plan viejo', '2026-10-01')").run(planId, patientId);
    for (const m of meals) {
        db.prepare('INSERT INTO patient_plan_meals (id, patient_plan_id, day_of_week, meal_type, recipe_id) VALUES (?, ?, ?, ?, ?)')
            .run(randomUUID(), planId, m.day, m.mealType, m.recipeId);
    }
    return planId;
}
const putPlan = (patientId, planId, body) => api().put(`/api/patients/${patientId}/plans/${planId}`).send(body);

test('R87-07a: plan viejo con receta desactivada: reenviar la misma lista la guarda y la conserva', async () => {
    const p = await createPatient();
    const ing = await createIngredient();
    const receta = await createRecipe(ing.id);
    const planId = legacyPlan(p.id, [{ day: 'monday', mealType: 'lunch', recipeId: receta.id }]);
    assert.equal((await api().delete(`/api/recipes/${receta.id}`)).status, 200);

    const lista = getPlan(p.id, planId).items.map(i => ({ day: i.day, mealType: i.mealType, kind: i.kind, recipeId: i.recipeId }));
    assert.equal(lista.length, 1, 'la lectura muestra la receta vieja, aunque esté desactivada');
    const res = await putPlan(p.id, planId, { items: lista });
    assert.equal(res.status, 200);
    assert.deepEqual(getPlan(p.id, planId).items.map(i => i.recipeId), [receta.id]);
});

test('R87-07b: esa misma receta desactivada, agregada a otra comida, sigue dando 400', async () => {
    const p = await createPatient();
    const ing = await createIngredient();
    const receta = await createRecipe(ing.id);
    const planId = legacyPlan(p.id, [{ day: 'monday', mealType: 'lunch', recipeId: receta.id }]);
    assert.equal((await api().delete(`/api/recipes/${receta.id}`)).status, 200);

    const res = await putPlan(p.id, planId, { items: [
        { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id },
        { day: 'tuesday', mealType: 'dinner', kind: 'recipe', recipeId: receta.id }
    ] });
    assert.equal(res.status, 400);
});

test('R87-07c: primer guardado de un plan viejo que cambia una comida: las demás comidas se conservan', async () => {
    const p = await createPatient();
    const ing = await createIngredient();
    const r1 = await createRecipe(ing.id);
    const r2 = await createRecipe(ing.id);
    const r3 = await createRecipe(ing.id);
    const planId = legacyPlan(p.id, [
        { day: 'monday', mealType: 'lunch', recipeId: r1.id },
        { day: 'tuesday', mealType: 'dinner', recipeId: r2.id }
    ]);
    // La paciente ve el plan completo y cambia solo el lunes al almuerzo: se reenvía la semana entera
    const semana = getPlan(p.id, planId).items.map(i => ({ day: i.day, mealType: i.mealType, kind: 'recipe', recipeId: i.recipeId }));
    const cambiada = semana.map(i => (i.day === 'monday' ? { ...i, recipeId: r3.id } : i));
    assert.equal((await putPlan(p.id, planId, { items: cambiada })).status, 200);

    // Segundo guardado sin cambios: la lectura ya viene de filas nuevas y no debe perder nada
    const otra = getPlan(p.id, planId).items.map(i => ({ day: i.day, mealType: i.mealType, kind: 'recipe', recipeId: i.recipeId }));
    assert.equal((await putPlan(p.id, planId, { items: otra })).status, 200);
    const despues = getPlan(p.id, planId);
    assert.equal(despues.weekPlan.monday.lunch, r3.id);
    assert.equal(despues.weekPlan.tuesday.dinner, r2.id, 'la comida que no se tocó sigue en el plan y en su espejo');
    assert.deepEqual(despues.items.map(i => i.recipeId).sort(), [r2.id, r3.id].sort());
});
