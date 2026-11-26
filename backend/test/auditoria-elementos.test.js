// Trazabilidad (revisión de master, PR 87): la foto de auditoría de la semana y del plan incluye los elementos,
// para que agregar, quitar o cambiar un alimento o unos custom_lines deje rastro en el historial.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');
const { api, db, admin, createIngredient, createPatient, createRecipe } = require('./helpers');
const { planner } = require('./planner-items-helpers');
const audit = require('../src/audit/log');

const ctx = { orgId: admin.orgId, userId: admin.userId };
const lastEntry = (entity, patientId) => audit.list(ctx, { entity, patientId, limit: 1, offset: 0 }).rows[0];

test('planner: agregar un alimento suelto a una comida deja rastro en el historial, con su nombre', async () => {
    const p = await createPatient();
    const pl = await planner(p.id);
    const receta = await createRecipe((await createIngredient()).id);
    const manzana = await createIngredient({ name: 'Manzana ficticia', kcalPer100g: 52 });
    await api().put(`/api/planner/${pl.id}`).send({ items: [{ day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id }] });

    await api().put(`/api/planner/${pl.id}`).send({ items: [
        { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id },
        { day: 'monday', mealType: 'lunch', kind: 'food', ingredientId: manzana.id, grams: 150 }
    ] });

    const entry = lastEntry('planner', p.id);
    assert.ok(entry.changes.items, 'el cambio de elementos debe quedar en el historial');
    const agregado = entry.changes.items[1].find(i => i.kind === 'food');
    assert.equal(agregado.ingredient_name, 'Manzana ficticia');
    assert.equal(agregado.grams, 150);
});

test('planner: quitar los ingredientes propios de una receta queda en el historial', async () => {
    const p = await createPatient();
    const pl = await planner(p.id);
    const ing = await createIngredient();
    const receta = await createRecipe(ing.id);
    await api().put(`/api/planner/${pl.id}`).send({ items: [
        { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id, customLines: [{ ingredientId: ing.id, grams: 80 }] }
    ] });
    await api().put(`/api/planner/${pl.id}`).send({ items: [{ day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id }] });

    const entry = lastEntry('planner', p.id);
    assert.ok(entry.changes.items, 'quitar los ingredientes propios debe quedar en el historial');
    assert.notEqual(entry.changes.items[0].find(i => i.custom_lines), undefined, 'antes tenía ingredientes propios');
    assert.equal(entry.changes.items[1].find(i => i.custom_lines), undefined, 'después ya no');
});

test('plan viejo: agregar un alimento a un plan guardado antes de 3b deja rastro en el historial', async () => {
    const p = await createPatient();
    const receta = await createRecipe((await createIngredient()).id);
    const manzana = await createIngredient({ name: 'Manzana ficticia', kcalPer100g: 52 });
    const planId = randomUUID();
    db.prepare("INSERT INTO patient_plans (id, patient_id, name, start_date) VALUES (?, ?, 'Plan viejo', '2026-10-01')").run(planId, p.id);
    db.prepare('INSERT INTO patient_plan_meals (id, patient_plan_id, day_of_week, meal_type, recipe_id) VALUES (?, ?, ?, ?, ?)')
        .run(randomUUID(), planId, 'monday', 'lunch', receta.id);

    const res = await api().put(`/api/patients/${p.id}/plans/${planId}`).send({ items: [
        { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: receta.id },
        { day: 'monday', mealType: 'lunch', kind: 'food', ingredientId: manzana.id, grams: 150 }
    ] });
    assert.equal(res.status, 200);

    const entry = lastEntry('plan', p.id);
    assert.ok(entry.changes.items, 'el cambio del plan viejo debe quedar en el historial');
    assert.ok(entry.changes.items[1].some(i => i.kind === 'food' && i.ingredient_name === 'Manzana ficticia'));
});

test('las entradas viejas (con la foto de tablas viejas) se leen tal como están guardadas', async () => {
    const p = await createPatient();
    const viejo = { meals: [[null, [{ day: 'monday', meal_type: 'lunch', recipe_id: 'x' }]]] };
    const { lastInsertRowid } = db.prepare(`INSERT INTO audit_log (org_id, user_id, action, entity, entity_id, patient_id, changes, created_at)
        VALUES (?, ?, 'update', 'planner', ?, ?, ?, '2026-10-01T10:00:00Z')`).run(admin.orgId, admin.userId, randomUUID(), p.id, JSON.stringify(viejo));
    const entry = audit.list(ctx, { entity: 'planner', patientId: p.id, limit: 5, offset: 0 }).rows.find(r => r.id === Number(lastInsertRowid));
    assert.deepEqual(entry.changes, viejo, 'la entrada vieja no cambia al leerla');
});

// La lectura en pantalla: texto entendible de los elementos que se agregaron o quitaron
test('historial: el cambio de elementos se describe con nombres, agregados y quitados', () => {
    const file = path.join(__dirname, '../../frontend/public/js/audit-items.js');
    const sandbox = vm.createContext({});
    vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox);
    const AuditItems = vm.runInContext('AuditItems', sandbox);
    const ensalada = { day: 'monday', meal_type: 'lunch', position: 1, kind: 'recipe', recipe_id: 'r1', recipe_name: 'Ensalada', ingredient_id: null, ingredient_name: null, grams: null, custom_lines: null };
    const manzana = { day: 'monday', meal_type: 'lunch', position: 2, kind: 'food', recipe_id: null, recipe_name: null, ingredient_id: 'i1', ingredient_name: 'Manzana', grams: 150, custom_lines: null };
    // The module runs in its own context: compare plain values
    const plano = (lista) => JSON.parse(JSON.stringify(lista.map(c => [c.action, c.text])));
    assert.deepEqual(plano(AuditItems.diff([ensalada], [ensalada, manzana])), [['agregado', 'Manzana 150 g']]);
    assert.deepEqual(plano(AuditItems.diff([ensalada, manzana], [ensalada])), [['quitado', 'Manzana 150 g']]);
});

// Plan viejo (sin filas de elementos): la foto de «antes» debe leer lo mismo que el plan, no quedar vacía.
test('plan viejo con dos comidas: cambiar una solo muestra ese cambio en el historial', async () => {
    const p = await createPatient();
    const r1 = await createRecipe((await createIngredient()).id);
    const r2 = await createRecipe((await createIngredient()).id);
    const r3 = await createRecipe((await createIngredient()).id);
    const planId = randomUUID();
    db.prepare("INSERT INTO patient_plans (id, patient_id, name, start_date) VALUES (?, ?, 'Plan viejo', '2026-10-01')").run(planId, p.id);
    for (const [day, meal, recipe] of [['monday', 'lunch', r1.id], ['tuesday', 'dinner', r2.id]]) {
        db.prepare('INSERT INTO patient_plan_meals (id, patient_plan_id, day_of_week, meal_type, recipe_id) VALUES (?, ?, ?, ?, ?)')
            .run(randomUUID(), planId, day, meal, recipe);
    }
    // La paciente reenvía la semana completa y cambia solo el lunes al almuerzo
    const res = await api().put(`/api/patients/${p.id}/plans/${planId}`).send({ items: [
        { day: 'monday', mealType: 'lunch', kind: 'recipe', recipeId: r3.id },
        { day: 'tuesday', mealType: 'dinner', kind: 'recipe', recipeId: r2.id }
    ] });
    assert.equal(res.status, 200);

    const entry = lastEntry('plan', p.id);
    const antes = entry.changes.items[0];
    const despues = entry.changes.items[1];
    assert.deepEqual(antes.map(i => i.recipe_id).sort(), [r1.id, r2.id].sort(), 'la foto de antes trae las dos comidas del plan viejo');
    assert.ok(antes.every(i => i.recipe_name), 'con nombres');
    assert.deepEqual(despues.map(i => i.recipe_id).sort(), [r2.id, r3.id].sort());

    // Y el historial, al describirlo, muestra solo el cambio del lunes
    const file = path.join(__dirname, '../../frontend/public/js/audit-items.js');
    const sandbox = vm.createContext({});
    vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox);
    const AuditItems = vm.runInContext('AuditItems', sandbox);
    const cambios = JSON.parse(JSON.stringify(AuditItems.diff(antes, despues).map(c => [c.action, c.day, c.mealType])));
    assert.deepEqual(cambios, [['quitado', 'monday', 'lunch'], ['agregado', 'monday', 'lunch']]);
});

// R87-09 (revisión de Codex): el resumen cuenta repeticiones y ve el orden; no colapsa duplicados ni oculta reordenes.
test('historial: una manzana más (idéntica a otra) se muestra como agregado; reordenar se muestra como reordenado', () => {
    const file = path.join(__dirname, '../../frontend/public/js/audit-items.js');
    const sandbox = vm.createContext({});
    vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox);
    const AuditItems = vm.runInContext('AuditItems', sandbox);
    const plano = (lista) => JSON.parse(JSON.stringify(lista.map(c => [c.action, c.text])));
    const manzana = { day: 'monday', meal_type: 'lunch', position: 1, kind: 'food', recipe_id: null, recipe_name: null, ingredient_id: 'i1', ingredient_name: 'Manzana', grams: 150, custom_lines: null };
    const ensalada = { day: 'monday', meal_type: 'lunch', position: 2, kind: 'recipe', recipe_id: 'r1', recipe_name: 'Ensalada', ingredient_id: null, ingredient_name: null, grams: null, custom_lines: null };
    // Una manzana pasa a dos manzanas idénticas: se agrega una
    assert.deepEqual(plano(AuditItems.diff([manzana], [manzana, { ...manzana, position: 2 }])), [['agregado', 'Manzana 150 g']]);
    // Las mismas dos manzanas se quitan una: se quita una
    assert.deepEqual(plano(AuditItems.diff([manzana, { ...manzana, position: 2 }], [manzana])), [['quitado', 'Manzana 150 g']]);
    // Misma comida, otro orden: reordenado (no sin cambios)
    assert.deepEqual(plano(AuditItems.diff([ensalada, manzana], [manzana, ensalada])), [['reordenado', 'orden de la comida']]);
    // Nada cambió: nada
    assert.deepEqual(plano(AuditItems.diff([ensalada, manzana], [ensalada, manzana])), []);
});
