// Licencias: el cupo y el vencimiento se revisan al habilitar el portal, y "Tu plan" se lee por rol
const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, sessionFor, createPatient } = require('./helpers');
const auth = require('../src/repos/auth');
const platform = require('../src/repos/platform-auth');
const portal = require('../src/repos/portal');

let n = 0;
const bossCookie = () => {
    const user = auth.createUser({ email: `jefe-cupo${++n}@ejemplo.com`, name: 'Ariel', password: 'clave-segura-1' });
    platform.addPlatformUser(user.id);
    return `nutri_plat_sid=${platform.createPlatformSession({ userId: user.id })}`;
};
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (day, k) => new Date(Date.parse(`${day}T00:00:00Z`) + k * 86400000).toISOString().slice(0, 10);

// A consultorio made through the platform (trial: 3 seats), with a staff session for it
async function orgWithTrial() {
    const cookie = bossCookie();
    const res = await request(app).post('/platform-api/orgs').set('Cookie', cookie)
        .send({ name: `Consultorio cupo ${n}`, contactEmail: `c${++n}@ejemplo.com`, contactPhone: '0981' });
    assert.equal(res.status, 201);
    return { cookie, orgId: res.body.data.orgId, staff: sessionFor('admin', res.body.data.orgId) };
}

// Enables the portal for a new patient of the consultorio; returns the patient
async function enableNew(staff, email) {
    const pat = await createPatient({ firstName: 'Pac', lastName: email.split('@')[0] }, staff);
    return portal.enable({ orgId: staff.orgId, userId: staff.userId, ip: null }, pat.id, email);
}
const ctxOf = (staff) => ({ orgId: staff.orgId, userId: staff.userId, ip: null });

test('sin suscripción no hay límite', async () => {
    const staff = sessionFor('admin');
    for (const i of [1, 2, 3, 4]) await enableNew(staff, `sinlimite${i}${n}@ejemplo.com`);
});

test('prueba gratis: 3 licencias, la cuarta se rechaza y liberar un lugar la deja pasar', async () => {
    const { staff } = await orgWithTrial();
    const a = await enableNew(staff, `a${n}@ejemplo.com`);
    await enableNew(staff, `b${n}@ejemplo.com`);
    await enableNew(staff, `c${n}@ejemplo.com`);
    await assert.rejects(enableNew(staff, `d${n}@ejemplo.com`), (err) => err.status === 409 && err.message === 'Usaste 3 de 3 licencias');
    portal.disable({ orgId: staff.orgId, userId: staff.userId, ip: null }, a.patient_id);
    await enableNew(staff, `d2${n}@ejemplo.com`);
});

test('cambiar el correo de un acceso activo no consume una licencia nueva', async () => {
    const { staff } = await orgWithTrial();
    const a = await enableNew(staff, `uno${n}@ejemplo.com`);
    await enableNew(staff, `dos${n}@ejemplo.com`);
    await enableNew(staff, `tres${n}@ejemplo.com`);
    const changed = portal.enable(ctxOf(staff), a.patient_id, `uno-nuevo${n}@ejemplo.com`);
    assert.equal(changed.google_email, `uno-nuevo${n}@ejemplo.com`);
});

test('suscripción vencida: no se habilita ningún acceso nuevo (403)', async () => {
    const { cookie, orgId, staff } = await orgWithTrial();
    const plan = await request(app).post('/platform-api/plans').set('Cookie', cookie).send({ name: 'Inicial', patientSeats: 10, price: 90000 });
    await request(app).put(`/platform-api/orgs/${orgId}/plan`).set('Cookie', cookie).send({ planId: plan.body.data.plan.id, seats: 10 });
    await request(app).post(`/platform-api/orgs/${orgId}/payments`).set('Cookie', cookie)
        .send({ amount: 1, method: 'efectivo', paidThrough: addDays(today(), -60) });
    await assert.rejects(enableNew(staff, `vencido${n}@ejemplo.com`), (err) => err.status === 403 && err.code === 'SUBSCRIPTION_EXPIRED');
});

test('Tu plan: admin y nutricionista lo leen; recepción no', async () => {
    const { orgId, staff } = await orgWithTrial();
    await enableNew(staff, `tp${n}@ejemplo.com`);
    const admin = await request(app).get('/api/subscription').set('Cookie', staff.cookie);
    assert.equal(admin.status, 200);
    assert.equal(admin.body.data.state, 'trial');
    assert.equal(admin.body.data.seats, 3);
    assert.equal(admin.body.data.used, 1);
    assert.equal(admin.body.data.pending, null);
    const nutri = sessionFor('nutricionista', orgId);
    assert.equal((await request(app).get('/api/subscription').set('Cookie', nutri.cookie)).status, 200);
    const recepcion = sessionFor('recepcion', orgId);
    assert.equal((await request(app).get('/api/subscription').set('Cookie', recepcion.cookie)).status, 403);
});

test('Tu plan: sin suscripción responde unlimited y no muestra datos de otros consultorios', async () => {
    const staff = sessionFor('admin');
    const res = await request(app).get('/api/subscription').set('Cookie', staff.cookie);
    assert.deepEqual(res.body.data, { state: 'unlimited' });
});

test('Tu plan: con un aviso de baja, muestra a quiénes pausaría', async () => {
    const { cookie, orgId, staff } = await orgWithTrial();
    const plan = await request(app).post('/platform-api/plans').set('Cookie', cookie).send({ name: 'Mediano', patientSeats: 3, price: 1 });
    await request(app).put(`/platform-api/orgs/${orgId}/plan`).set('Cookie', cookie).send({ planId: plan.body.data.plan.id, seats: 3 });
    await enableNew(staff, `p1${n}@ejemplo.com`);
    await enableNew(staff, `p2${n}@ejemplo.com`);
    await enableNew(staff, `p3${n}@ejemplo.com`);
    await request(app).put(`/platform-api/orgs/${orgId}/plan`).set('Cookie', cookie).send({ planId: plan.body.data.plan.id, seats: 2 });
    const res = await request(app).get('/api/subscription').set('Cookie', staff.cookie);
    assert.equal(res.body.data.pending.seats, 2);
    assert.equal(res.body.data.pending.wouldPause.length, 1);
    assert.ok(res.body.data.pending.wouldPause[0].patientName, 'nombre para el nutricionista');
});
