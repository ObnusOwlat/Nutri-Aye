// Patient portal, shopping list: built from the patient's own plan, only the week's Monday or the next one,
// and nothing that is not on the list (no notes, no nutrition, no other patient's foods).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, api, createIngredient, createRecipe, createPatient, seedNutrients } = require('./helpers');
const { enabledLogin, portalGet, patientWithWeek, TODAY, todayKey, shift } = require('./portal-helpers');
const portal = require('../src/repos/portal');

const weekFor = (offset) => portal.addDays(portal.mondayOf(TODAY), offset * 7);

test('la lista sale del plan del paciente: cantidades, envase y nombre, sin notas ni nutrientes', async () => {
    const { patient } = await patientWithWeek({ notes: 'NOTA-SECRETA-DE-CONSULTA' });
    const food = db.prepare("SELECT ingredient_id AS id FROM recipe_ingredients ORDER BY rowid DESC LIMIT 1").get();
    db.prepare("UPDATE ingredients SET package_amount = 1000, package_unit = 'g', name = 'Arroz (incluye alimentos para diabéticos)' WHERE id = ?").run(food.id);
    const cookie = await enabledLogin(patient.id, 'lista-plan@ejemplo.com');

    const res = await portalGet(`/portal-api/shopping?week=${weekFor(0)}`, cookie);
    assert.equal(res.status, 200);
    const items = res.body.data.groups.flatMap(g => g.items);
    const rice = items.find(i => i.grams === 200);
    assert.ok(rice, 'la receta de la semana aporta 200 g');
    assert.equal(rice.name, 'Arroz', 'sin el texto entre paréntesis del catálogo');
    assert.deepEqual(rice.pack, { count: 1, size: 1000, unit: 'g' }, 'un envase de 1 kg cubre 200 g');
    const raw = JSON.stringify(res.body);
    assert.ok(!raw.includes('NOTA-SECRETA-DE-CONSULTA'));
    assert.ok(!raw.includes('kcal') && !raw.includes('nutrition') && !raw.includes('patientId'));
});

test('solo el lunes de esta semana o de la próxima; otra fecha da 400', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'lista-fechas@ejemplo.com');
    assert.equal((await portalGet('/portal-api/shopping', cookie)).status, 200, 'sin fecha: esta semana');
    assert.equal((await portalGet(`/portal-api/shopping?week=${weekFor(1)}`, cookie)).status, 200);
    assert.equal((await portalGet(`/portal-api/shopping?week=${weekFor(2)}`, cookie)).status, 400, 'dentro de dos semanas no');
    assert.equal((await portalGet(`/portal-api/shopping?week=${shift(1)}`, cookie)).status, 400, 'una fecha que no es lunes no');
    assert.equal((await portalGet('/portal-api/shopping?week=2026-02-30', cookie)).status, 400, 'fecha inexistente');
});

test('la lista de otro paciente no aparece, y cada paciente tiene su clave de guardado', async () => {
    seedNutrients();
    const other = await createPatient({ firstName: 'Vecina' });
    const foreign = await createIngredient({ name: `Quinoa ajena ${Math.random()}` });
    const recipe = await createRecipe(foreign.id, { name: 'Ajena' });
    const plan = (await api().post('/api/planner').send({ patientId: other.id })).body.data;
    await api().put(`/api/planner/${plan.id}`).send({ meals: [{ day: todayKey, mealType: 'lunch', recipeId: recipe.id }] });

    const { patient } = await patientWithWeek();
    const mine = await enabledLogin(patient.id, 'lista-mia@ejemplo.com');
    const theirs = await enabledLogin(other.id, 'lista-otra@ejemplo.com');
    const a = (await portalGet(`/portal-api/shopping?week=${weekFor(0)}`, mine)).body.data;
    const b = (await portalGet(`/portal-api/shopping?week=${weekFor(0)}`, theirs)).body.data;
    assert.ok(!JSON.stringify(a).includes('Quinoa ajena'));
    assert.ok(JSON.stringify(b).includes('Quinoa ajena'));
    assert.notEqual(a.storageKey, b.storageKey);
    assert.match(a.storageKey, /^na:shop:[0-9a-f]{16}:\d{4}-\d{2}-\d{2}$/);
});
