// Patient portal, stage 2A: meals marked (followed / skipped / other), the day's clock in the
// consultorio's time zone, measures and exercise pictures. Shares its fixtures with portal.test.js.
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers');
const {
    admin, sessionFor, api, createPatient, createRecipe, createIngredient, seedNutrients,
    enabledLogin, portalGet, portalPut, patientWithWeek, TODAY, todayKey, shift, squat, walk
} = require('./portal-helpers');
const portal = require('../src/repos/portal');
const portalMeals = require('../src/repos/portal-meals');

const markMeal = (cookie, body) => portalPut('/portal-api/meal-checks', cookie, { date: TODAY, mealType: 'lunch', ...body });

// ---------- the day in the consultorio's time zone ----------

test('"hoy" es el día de Paraguay: a las 22:30 de Asunción el servidor en UTC ya marca el día siguiente', async () => {
    const { patient } = await patientWithWeek({ firstName: 'Reloj' });
    const cookie = await enabledLogin(patient.id, 'reloj@ejemplo.com');

    // 22:30 in Asunción (UTC-3) is 01:30 UTC of the next day: the server's date there is TODAY + 1
    const nowInAsuncion = new Date(`${shift(1)}T01:30:00Z`);
    assert.equal(portal.todayIso(nowInAsuncion), TODAY);
    assert.equal(portal.todayIso(new Date(`${shift(1)}T02:59:00Z`)), TODAY, '23:59 en Asunción sigue siendo el día');
    assert.equal(portal.todayIso(new Date(`${shift(1)}T03:00:00Z`)), shift(1), 'a las 00:00 de Asunción cambia el día');

    mock.timers.enable({ apis: ['Date'], now: nowInAsuncion });
    try {
        const today = (await portalGet('/portal-api/today', cookie)).body.data;
        assert.equal(today.date, TODAY);
        assert.equal(today.today, TODAY);
        assert.equal(today.canTick, true, 'hoy se puede marcar');
        const ticked = await portalPut('/portal-api/checks', cookie, { date: TODAY, itemId: squat.id, done: true });
        assert.equal(ticked.status, 200);
    } finally {
        mock.timers.reset();
    }
});

// ---------- marking meals ----------

test('marcar una comida: seguida, salteada u otra cosa con nota, y desmarcar sin borrar', async () => {
    const { patient } = await patientWithWeek({ firstName: 'Comidas' });
    const cookie = await enabledLogin(patient.id, 'comidas-marcar@ejemplo.com');
    const mealOf = async () => (await portalGet(`/portal-api/today?date=${TODAY}`, cookie)).body.data.meals[0];

    assert.equal((await mealOf()).check, null, 'sin marcar al principio');

    assert.equal((await markMeal(cookie, { status: 'followed' })).status, 200);
    assert.equal((await mealOf()).check.status, 'followed');

    assert.equal((await markMeal(cookie, { status: 'skipped' })).status, 200);
    assert.equal((await mealOf()).check.status, 'skipped');

    const other = await markMeal(cookie, { status: 'other', note: '  Milanesa con ensalada  ' });
    assert.equal(other.status, 200);
    assert.equal(other.body.data.note, 'Milanesa con ensalada', 'la nota se recorta');
    assert.deepEqual((await mealOf()).check, { status: 'other', note: 'Milanesa con ensalada' });

    assert.equal((await markMeal(cookie, { status: null })).status, 200);
    assert.equal((await mealOf()).check, null, 'desmarcada');
    const row = db.prepare('SELECT status FROM meal_checks WHERE patient_id = ? AND meal_type = ?').get(patient.id, 'lunch');
    assert.ok(row, 'la fila queda: nada se borra');
    assert.equal(row.status, null);
});

test('una nota solo se guarda con "otra cosa" y tiene como máximo 140 caracteres', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'nota-limite@ejemplo.com');

    const seguida = await markMeal(cookie, { status: 'followed', note: 'no debería guardarse' });
    assert.equal(seguida.status, 200);
    assert.equal(seguida.body.data.note, null);

    assert.equal((await markMeal(cookie, { status: 'other', note: 'x'.repeat(141) })).status, 400);
    assert.equal((await markMeal(cookie, { status: 'other', note: 'x'.repeat(140) })).status, 200);
});

test('solo comidas del plan, estados válidos y la misma ventana que los ejercicios', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'validas@ejemplo.com');

    assert.equal((await markMeal(cookie, { status: 'followed', mealType: 'dinner' })).status, 404, 'la cena no está en el plan');
    assert.equal((await markMeal(cookie, { status: 'comio' })).status, 400, 'estado inventado');
    assert.equal((await markMeal(cookie, { status: 'followed', mealType: 'brunch' })).status, 400, 'tipo de comida inventado');
    assert.equal((await markMeal(cookie, { status: 'followed', date: shift(-3) })).status, 400);
    assert.equal((await markMeal(cookie, { status: 'followed', date: shift(1) })).status, 400);
    assert.equal((await markMeal(cookie, { status: 'followed', date: shift(-2) })).status, 404, 'hace 2 días: solo si estaba en el plan');
});

test('una comida marcada en la semana cuenta como cumplida en el resumen', async () => {
    // The plan repeats every week: the same weekday 7 days back has the lunch too, and it is unmarked
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'semana-comidas@ejemplo.com');
    assert.equal((await api().get(`/api/patients/${patient.id}/portal`)).body.data.lastWeek.meals.done, 0);

    await markMeal(cookie, { status: 'followed' });
    const week = (await api().get(`/api/patients/${patient.id}/portal`)).body.data.lastWeek;
    assert.deepEqual(week.meals, { total: 2, done: 1 });

    await markMeal(cookie, { status: 'other', note: 'Otra cosa' });
    const again = (await api().get(`/api/patients/${patient.id}/portal`)).body.data.lastWeek;
    assert.deepEqual(again.meals, { total: 2, done: 0 }, 'otra cosa no cuenta como seguida');
});

// ---------- the nutricionista sees the marks ----------

test('la ficha lista las comidas marcadas con su nota; recepción no las ve', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'ficha-comidas@ejemplo.com');
    await markMeal(cookie, { status: 'other', note: 'Sopa paraguaya' });

    const res = await api().get(`/api/patients/${patient.id}/meal-checks?from=${shift(-6)}&to=${TODAY}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data, [{ date: TODAY, mealType: 'lunch', status: 'other', note: 'Sopa paraguaya' }]);

    const front = sessionFor('recepcion', admin.orgId);
    assert.equal((await api(front).get(`/api/patients/${patient.id}/meal-checks?from=${TODAY}&to=${TODAY}`)).status, 403);
    assert.equal((await api().get(`/api/patients/${patient.id}/meal-checks?from=${TODAY}&to=${shift(-1)}`)).status, 400);
});

// ---------- what the patient sees about each meal ----------

test('la receta llega con su preparación y cada ingrediente con su medida casera', async () => {
    seedNutrients();
    const rice = await createIngredient({ name: `Arroz medida ${Math.random()}` });
    db.prepare(`INSERT INTO ingredient_portions (ingredient_id, sequence, amount, unit, modifier, gram_weight)
                VALUES (?, 1, 1, 'cup', NULL, 160)`).run(rice.id);
    const recipe = await createRecipe(rice.id, { name: 'Arroz con medida', instructions: 'Lavar y hervir 20 minutos', ingredients: [{ ingredientId: rice.id, grams: 320 }] });
    const patient = await createPatient({ firstName: 'Medidas' });
    const plan = (await api().post('/api/planner').send({ patientId: patient.id })).body.data;
    await api().put(`/api/planner/${plan.id}`).send({ meals: [{ day: todayKey, mealType: 'lunch', recipeId: recipe.id }] });
    const cookie = await enabledLogin(patient.id, 'medidas@ejemplo.com');

    const meal = (await portalGet(`/portal-api/today?date=${TODAY}`, cookie)).body.data.meals[0];
    assert.equal(meal.recipe.instructions, 'Lavar y hervir 20 minutos');
    const [line] = meal.recipe.ingredients;
    assert.equal(line.grams, 320);
    assert.match(line.measure, /^2 × .+ \(320 g\)$/, 'dos porciones de 160 g');
});

test('la medida casera solo aparece cuando los gramos son porción exacta; si no, quedan los gramos', async () => {
    seedNutrients();
    const flour = await createIngredient({ name: `Harina medida ${Math.random()}` });
    db.prepare(`INSERT INTO ingredient_portions (ingredient_id, sequence, amount, unit, modifier, gram_weight)
                VALUES (?, 1, 1, 'cup', NULL, 160)`).run(flour.id);

    const portions = portalMeals.portionsFor([flour.id]).get(flour.id);
    assert.match(portalMeals.measureOf(portions, 160), /\(160 g\)$/);
    assert.equal(portalMeals.measureOf(portions, 200), null, '200 g no es porción entera');
    assert.equal(portalMeals.measureOf(portalMeals.portionsFor(['ingrediente-sin-porciones']).get('ingrediente-sin-porciones'), 100), null);
});

test('un ejercicio del catálogo trae su descripción y sin imagen (no se le revela la IP a wger); un paseo no', async () => {
    const { patient } = await patientWithWeek();
    const withPicture = { id: 'ej-con-foto', kind: 'exercise', refId: '1479', name: 'Rotación con polea', activityId: 'pesas_general', sets: 3, reps: 10, weightKg: 10, restSec: 60 };
    const plan = (await api().post('/api/planner').send({ patientId: patient.id })).body.data;
    await api().put(`/api/planner/${plan.id}`).send({ activityPlan: { [todayKey]: [withPicture, walk] } });
    const cookie = await enabledLogin(patient.id, 'foto@ejemplo.com');

    const today = (await portalGet(`/portal-api/today?date=${TODAY}`, cookie)).body.data;
    const [pulley, short] = today.exercises;
    assert.equal(pulley.image, undefined, 'sin imagen externa');
    assert.ok(pulley.description.length > 10);
    assert.equal(short.image, undefined);
    assert.equal(short.description, null);
    assert.ok(!JSON.stringify(today).includes('NOTA-INTERNA-EJERCICIO'));
});

test('las comidas que se ven y se marcan no llevan notas internas ni ids del consultorio', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'sin-internos@ejemplo.com');
    const marked = await markMeal(cookie, { status: 'followed' });
    assert.deepEqual(Object.keys(marked.body.data).sort(), ['date', 'mealType', 'note', 'status']);
    const today = JSON.stringify((await portalGet(`/portal-api/today?date=${TODAY}`, cookie)).body);
    assert.ok(!today.includes('NOTA-SECRETA-DE-CONSULTA'));
    assert.ok(!today.includes(admin.orgId));
});
