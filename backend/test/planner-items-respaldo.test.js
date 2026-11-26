const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { api, db, admin, sessionFor, createIngredient, createPatient, createRecipe } = require('./helpers');
const { planner } = require('./planner-items-helpers');

// Parte 3b-1 (respaldo y migración): ida y vuelta, respaldo viejo, ids ajenos y migración sin copiar planes.

test('respaldo: ida y vuelta con listas, alimentos sueltos y custom_lines; lo que se quitó vuelve a estar', async () => {
    const { exportBackup, importBackup } = require('../src/backup/serializer');
    const p = await createPatient();
    const pl = await planner(p.id);
    const ing = await createIngredient();
    const manzana = await createIngredient({ name: 'Manzana ficticia', kcalPer100g: 52 });
    const receta = await createRecipe(ing.id);
    await api().put(`/api/planner/${pl.id}`).send({ items: [
        { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id, customLines: [{ ingredientId: ing.id, grams: 80 }] },
        { day: 'monday', mealType: 'lunch', kind: 'food', ingredientId: manzana.id, grams: 150 }
    ] });
    const ctx = { orgId: admin.orgId, userId: null };
    const copia = JSON.parse(JSON.stringify(exportBackup(ctx)));
    const activos = () => db.prepare('SELECT kind, grams, custom_lines FROM week_planner_items WHERE planner_id = ? AND deactivated_at IS NULL ORDER BY position').all(pl.id);
    const antes = activos();
    assert.equal(antes.length, 2);

    await api().put(`/api/planner/${pl.id}`).send({ items: [{ day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id }] });
    importBackup(ctx, copia);

    assert.deepEqual(activos(), antes, 'la vuelta restaura la lista tal como estaba');
});

test('respaldo con un id de otro consultorio no importa nada', async () => {
    const { importBackup, exportBackup } = require('../src/backup/serializer');
    const ctx = { orgId: admin.orgId, userId: null };
    const p = await createPatient();
    const pl = await planner(p.id);
    const copia = JSON.parse(JSON.stringify(exportBackup(ctx)));
    const otro = sessionFor('admin');
    const ajeno = await createIngredient({ name: 'Ajeno ficticio' }, otro);
    const mia = await createRecipe((await createIngredient()).id);
    copia.tables.week_planner_items = [{ id: randomUUID(), planner_id: pl.id, day: 'monday', meal_type: 'lunch', position: 1, kind: 'recipe',
        recipe_id: mia.id, ingredient_id: null, grams: null, custom_lines: JSON.stringify([{ ingredientId: ajeno.id, grams: 10 }]), created_at: '2026-11-04T10:00:00Z' }];
    assert.throws(() => importBackup({ orgId: ctx.orgId, userId: null }, copia), /otro consultorio|no se importó nada/);
});

test('respaldo viejo (sin tablas de elementos): las comidas se regeneran desde week_planner_meals', async () => {
    const { exportBackup, importBackup } = require('../src/backup/serializer');
    const p = await createPatient();
    const pl = await planner(p.id);
    const receta = await createRecipe((await createIngredient()).id);
    await api().put(`/api/planner/${pl.id}`).send({ meals: [{ day: 'friday', mealType: 'dinner', recipeId: receta.id }] });
    const ctx = { orgId: admin.orgId, userId: null };
    const copia = JSON.parse(JSON.stringify(exportBackup(ctx)));
    delete copia.tables.week_planner_items;
    delete copia.tables.patient_plan_items;
    importBackup(ctx, copia);
    const items = db.prepare('SELECT recipe_id FROM week_planner_items WHERE planner_id = ? AND deactivated_at IS NULL').all(pl.id);
    assert.deepEqual(items.map(i => i.recipe_id), [receta.id]);
});

test('migración: las comidas actuales quedan como elementos con las mismas recetas por comida', async () => {
    const { backfillItems } = require('../src/db/schema/planner-items');
    const p = await createPatient();
    const pl = await planner(p.id);
    const r1 = await createRecipe((await createIngredient()).id);
    const r2 = await createRecipe((await createIngredient()).id);
    db.prepare('INSERT INTO week_planner_meals (id, planner_id, day, meal_type, recipe_id) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), pl.id, 'sunday', 'breakfast', r1.id);
    db.prepare('INSERT INTO week_planner_meals (id, planner_id, day, meal_type, recipe_id) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), pl.id, 'sunday', 'breakfast', r2.id);
    db.prepare('DELETE FROM week_planner_items WHERE planner_id = ?').run(pl.id);
    backfillItems(db);
    const items = db.prepare('SELECT recipe_id, position FROM week_planner_items WHERE planner_id = ? AND day = ? AND meal_type = ? ORDER BY position').all(pl.id, 'sunday', 'breakfast');
    assert.deepEqual(items.map(i => [i.recipe_id, i.position]), [[r1.id, 1], [r2.id, 2]]);
});

// Revisión de Codex del PR 87 (R87-01): una plantilla con una receta común se respalda y restaura en la misma instalación.
test('R87-01: plantilla formato 2 con receta común y alimento propio: se respalda y restaura sin rechazo', async () => {
    const { exportBackup, importBackup } = require('../src/backup/serializer');
    const ing = await createIngredient();
    const base = await createRecipe(ing.id);
    const comun = randomUUID();
    // Receta común sin líneas (copia de la fila base): el catálogo no necesita sus ingredientes
    db.prepare("INSERT INTO recipes (id, org_id, name, category_id, created_at, updated_at) SELECT ?, NULL, 'Común ficticia', category_id, datetime('now'), datetime('now') FROM recipes WHERE id = ?").run(comun, base.id);
    const res = await api().post('/api/diet-templates').send({ name: 'Plantilla con común', weekPlan: { version: 2, days: {
        monday: { lunch: [{ kind: 'recipe', recipeId: comun }, { kind: 'food', ingredientId: ing.id, grams: 100 }] }
    } } });
    assert.equal(res.status, 201);
    const copia = JSON.parse(JSON.stringify(exportBackup({ orgId: admin.orgId, userId: null })));
    assert.doesNotThrow(() => importBackup({ orgId: admin.orgId, userId: null }, copia));
    const despues = (await api().get('/api/diet-templates')).body.data.find(t => t.name === 'Plantilla con común');
    assert.equal(despues.weekPlan.version, 2);
    assert.equal(despues.weekPlan.days.monday.lunch[0].recipeId, comun);
});

// R87-02: la importación del navegador (solo lo que falta) regenera los elementos de un plan nuevo, sin duplicarlos.
test('R87-02: importación del navegador: un plan sin elementos recibe los de sus comidas, y no se duplican', async () => {
    const { exportBackup, importBackup } = require('../src/backup/serializer');
    const p = await createPatient();
    const receta = await createRecipe((await createIngredient()).id);
    const plan = (await api().post(`/api/patients/${p.id}/plans`).send({ name: 'Plan de navegador', weekPlan: { monday: { lunch: receta.id } } })).body.data;
    const ctx = { orgId: admin.orgId, userId: null };
    const copia = JSON.parse(JSON.stringify(exportBackup(ctx)));
    // Simulación del plan importado desde el navegador: sin elementos y sin la tabla nueva en el paquete
    db.prepare('DELETE FROM patient_plan_items WHERE patient_plan_id = ?').run(plan.id);
    delete copia.tables.patient_plan_items;
    const activos = () => db.prepare('SELECT recipe_id FROM patient_plan_items WHERE patient_plan_id = ? AND deactivated_at IS NULL').all(plan.id);

    importBackup(ctx, copia, { onlyNew: true });
    assert.deepEqual(activos().map(i => i.recipe_id), [receta.id]);

    importBackup(ctx, copia, { onlyNew: true });
    assert.equal(activos().length, 1, 'importar de nuevo no duplica los elementos');
});

// R87-03: la migración no copia los planes viejos a elementos: se leen desde patient_plan_meals (diseño §10).
test('R87-03: la migración no copia planes viejos; el plan se lee desde patient_plan_meals', async () => {
    const { backfillItems } = require('../src/db/schema/planner-items');
    const { getPlan } = require('../src/repos/plans');
    const p = await createPatient();
    const receta = await createRecipe((await createIngredient()).id);
    const planId = randomUUID();
    db.prepare("INSERT INTO patient_plans (id, patient_id, name, start_date) VALUES (?, ?, 'Plan viejo', '2026-10-01')").run(planId, p.id);
    db.prepare('INSERT INTO patient_plan_meals (id, patient_plan_id, day_of_week, meal_type, recipe_id) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), planId, 'monday', 'lunch', receta.id);
    db.prepare('DELETE FROM patient_plan_items WHERE patient_plan_id = ?').run(planId);

    backfillItems(db);

    const copiados = db.prepare('SELECT COUNT(*) AS n FROM patient_plan_items WHERE patient_plan_id = ?').get(planId).n;
    assert.equal(copiados, 0, 'los planes viejos no se copian a elementos');
    const leido = getPlan(p.id, planId);
    assert.equal(leido.weekPlan.monday.lunch, receta.id, 'el plan viejo se sigue leyendo igual');
    assert.deepEqual(leido.items.map(i => i.recipeId), [receta.id], 'los elementos se leen desde el plan viejo, sin copiarlos');
});
