// Only fictional records; process memory only. For independent browser verification.
process.env.DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';
const fs = require('fs');
const { app, db, api, admin, sessionFor, createIngredient, createRecipe, createPatient, seedNutrients } = require('./helpers');
const { enabledLogin, TODAY, todayKey } = require('./portal-helpers');
const { publishRecipeCatalog, catalogId } = require('../src/lib/publish-recipe-catalog');

async function main() {
    seedNutrients();
    const owner = sessionFor();
    const reception = sessionFor('recepcion', admin.orgId);
    const food = await createIngredient({ name: 'Manzana ficticia', kcalPer100g: 52 }, owner);
    db.prepare("UPDATE ingredients SET org_id = NULL, source = 'usda_sr_legacy' WHERE id = ?").run(food.id);
    const original = await createRecipe(food.id, { name: 'Compota ficticia de manzana', instructions: 'Cocinar la manzana.' }, owner);
    publishRecipeCatalog(db, { version: 1, sourceOrgId: owner.orgId, recipeIds: [original.id] }, { apply: true });
    const commonId = catalogId(original.id);
    const own = await createRecipe(food.id, { name: 'Privada ficticia del receptor' });
    const patient = await createPatient({ firstName: 'Paciente', lastName: 'Ficticio' });
    const planner = (await api().post('/api/planner').send({ patientId: patient.id })).body.data;
    await api().put(`/api/planner/${planner.id}`).send({ meals: [{ day: todayKey, mealType: 'lunch', recipeId: commonId }] });
    const portalCookie = await enabledLogin(patient.id, 'paciente-ficticio-catalogo@ejemplo.com');
    const port = Number(process.env.PORT || 3187);
    const server = app.listen(port, '127.0.0.1', () => {
        const info = { url: `http://127.0.0.1:${port}`, readerCookie: admin.cookie, ownerCookie: owner.cookie, receptionCookie: reception.cookie,
            portalCookie, commonId, originalId: original.id, privateId: own.id, patientId: patient.id, plannerId: planner.id, today: TODAY };
        if (process.env.FIXTURE_INFO) fs.writeFileSync(process.env.FIXTURE_INFO, JSON.stringify(info), { mode: 0o600 });
        console.log(JSON.stringify({ ready: true, url: info.url, infoFile: process.env.FIXTURE_INFO }));
    });
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => { db.close(); process.exit(0); }));
}
main().catch(error => { console.error(error); process.exit(1); });
