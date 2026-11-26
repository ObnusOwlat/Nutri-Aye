// Platform: alta con prueba, plan y cupo, pagos ("pagado hasta"), anulación, suspensión, planes y valores generales
const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, sessionFor, createPatient, db } = require('./helpers');
const auth = require('../src/repos/auth');
const platform = require('../src/repos/platform-auth');
const portal = require('../src/repos/portal');

let n = 0;
function boss() {
    const user = auth.createUser({ email: `jefe${++n}@ejemplo.com`, name: 'Ariel', password: 'clave-segura-1' });
    platform.addPlatformUser(user.id);
    return `nutri_plat_sid=${platform.createPlatformSession({ userId: user.id })}`;
}
const as = (cookie) => ({
    get: (p) => request(app).get(p).set('Cookie', cookie),
    post: (p) => request(app).post(p).set('Cookie', cookie),
    put: (p) => request(app).put(p).set('Cookie', cookie)
});
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (day, k) => new Date(Date.parse(`${day}T00:00:00Z`) + k * 86400000).toISOString().slice(0, 10);

// A consultorio created through the platform (with its trial)
async function newOrg(p, name = 'Consultorio Nuevo') {
    const res = await p.post('/platform-api/orgs').send({ name, contactEmail: `contacto${++n}@ejemplo.com`, contactPhone: '0981000000' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data.orgId;
}

test('alta de consultorio: exige correo y teléfono de contacto y arranca en prueba', async () => {
    const p = as(boss());
    const sinCorreo = await p.post('/platform-api/orgs').send({ name: 'Sin correo', contactPhone: '0981' });
    assert.equal(sinCorreo.status, 400);
    const sinTelefono = await p.post('/platform-api/orgs').send({ name: 'Sin tel', contactEmail: 'a@b.com' });
    assert.equal(sinTelefono.status, 400);
    const orgId = await newOrg(p);
    const list = await p.get('/platform-api/orgs');
    const row = list.body.data.orgs.find(o => o.orgId === orgId);
    assert.equal(row.state, 'trial');
    assert.equal(row.trialEndsAt, addDays(today(), 14)); // trial_days by default
    assert.equal(row.used, 0);
});

test('sin suscripción no se asigna plan ni se registra pago', async () => {
    const p = as(boss());
    const org = auth.createOrganization('Sin suscripción');
    assert.equal((await p.put(`/platform-api/orgs/${org.id}/plan`).send({ seats: 5 })).status, 409);
    assert.equal((await p.post(`/platform-api/orgs/${org.id}/payments`).send({ amount: 1, method: 'efectivo', paidThrough: today() })).status, 409);
});

test('pago: "pagado hasta" fija el período, la gracia y el estado activo', async () => {
    const p = as(boss());
    const orgId = await newOrg(p);
    const paidThrough = addDays(today(), 30);
    const res = await p.post(`/platform-api/orgs/${orgId}/payments`).send({
        amount: 300000, method: 'transferencia', reference: 'REF-1', invoiceNumber: '001-001-0000001', paidThrough
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.subscription.state, 'active');
    assert.equal(res.body.data.subscription.currentPeriodEnd, paidThrough);
    assert.equal(res.body.data.subscription.graceUntil, addDays(paidThrough, 7));
    const ficha = await p.get(`/platform-api/orgs/${orgId}`);
    assert.equal(ficha.body.data.payments.length, 1);
    assert.equal(ficha.body.data.payments[0].invoiceNumber, '001-001-0000001');
});

test('pago: fecha inválida, monto cero o sin forma de pago se rechazan', async () => {
    const p = as(boss());
    const orgId = await newOrg(p);
    assert.equal((await p.post(`/platform-api/orgs/${orgId}/payments`).send({ amount: 0, method: 'efectivo', paidThrough: '2026-12-01' })).status, 400);
    assert.equal((await p.post(`/platform-api/orgs/${orgId}/payments`).send({ amount: 10, method: 'efectivo', paidThrough: '01/12/2026' })).status, 400);
    assert.equal((await p.post(`/platform-api/orgs/${orgId}/payments`).send({ amount: 10, paidThrough: '2026-12-01' })).status, 400);
});

test('anular un pago no lo borra y vuelve el período al último que sigue vigente', async () => {
    const p = as(boss());
    const orgId = await newOrg(p);
    const first = await p.post(`/platform-api/orgs/${orgId}/payments`).send({ amount: 1, method: 'efectivo', paidThrough: addDays(today(), 10) });
    await p.post(`/platform-api/orgs/${orgId}/payments`).send({ amount: 1, method: 'efectivo', paidThrough: addDays(today(), 40) });
    const second = (await p.get(`/platform-api/orgs/${orgId}`)).body.data.payments.find(x => x.periodTo === addDays(today(), 40));
    const voided = await p.post(`/platform-api/payments/${second.id}/void`).send({ reason: 'monto mal cargado' });
    assert.equal(voided.status, 200);
    assert.ok(voided.body.data.payment.voidedAt);
    const ficha = (await p.get(`/platform-api/orgs/${orgId}`)).body.data;
    assert.equal(ficha.payments.length, 2, 'the voided payment stays in the ledger');
    assert.equal(ficha.subscription.currentPeriodEnd, addDays(today(), 10), 'back to the last valid period');
    assert.equal((await p.post(`/platform-api/payments/${second.id}/void`).send({})).status, 409);
    assert.ok(first.body.data.payment.id);
});

test('suspender gana sobre las fechas y levantarla vuelve al período', async () => {
    const p = as(boss());
    const orgId = await newOrg(p);
    await p.post(`/platform-api/orgs/${orgId}/payments`).send({ amount: 1, method: 'efectivo', paidThrough: addDays(today(), 30) });
    const sus = await p.put(`/platform-api/orgs/${orgId}/suspension`).send({ suspended: true });
    assert.equal(sus.body.data.subscription.state, 'suspended');
    const back = await p.put(`/platform-api/orgs/${orgId}/suspension`).send({ suspended: false });
    assert.equal(back.body.data.subscription.state, 'active');
    assert.equal((await p.put(`/platform-api/orgs/${orgId}/suspension`).send({ suspended: 'si' })).status, 400);
});

test('plan con cupo: bajar sin pasar el uso no deja aviso; bajar por debajo del uso sí, con fecha', async () => {
    const p = as(boss());
    const orgId = await newOrg(p);
    const plan = await p.post('/platform-api/plans').send({ name: 'Consultorio', patientSeats: 3, price: 150000, periodMonths: 1 });
    assert.equal(plan.status, 201);
    const set = await p.put(`/platform-api/orgs/${orgId}/plan`).send({ planId: plan.body.data.plan.id, seats: 3 });
    assert.equal(set.status, 200);
    assert.equal(set.body.data.subscription.seats, 3);
    assert.equal(set.body.data.subscription.pendingSeats, null);

    // Three patients with portal access: using all 3
    const staff = sessionFor('admin', orgId);
    for (const [i, name] of ['Ana', 'Beto', 'Carla'].entries()) {
        const pat = await createPatient({ firstName: name, lastName: 'Prueba' }, staff);
        portal.enable({ orgId, userId: staff.userId, ip: null }, pat.id, `paciente${i}${n}@ejemplo.com`);
    }
    const down = await p.put(`/platform-api/orgs/${orgId}/plan`).send({ planId: plan.body.data.plan.id, seats: 2 });
    assert.equal(down.status, 200);
    assert.equal(down.body.data.subscription.pendingSeats, 2);
    assert.ok(down.body.data.subscription.pendingFrom, 'notice date');
    assert.equal(down.body.data.pendingPause.length, 1, 'one access over the new limit');
    assert.deepEqual(down.body.data.pausedNow, [], 'nobody is paused in this request');
});

test('ficha: accesos sin nombres (la plataforma no ve pacientes)', async () => {
    const p = as(boss());
    const orgId = await newOrg(p);
    const ficha = (await p.get(`/platform-api/orgs/${orgId}`)).body.data;
    assert.ok(Array.isArray(ficha.accessesUsed));
    for (const a of ficha.accessesUsed) assert.equal(a.name, undefined);
});

test('planes: se crean, se editan y se desactivan, nunca se borran', async () => {
    const p = as(boss());
    const created = await p.post('/platform-api/plans').send({ name: 'Inicial', patientSeats: 10, price: 90000 });
    assert.equal(created.status, 201);
    assert.equal(created.body.data.plan.currency, 'PYG');
    assert.equal((await p.post('/platform-api/plans').send({ name: '', patientSeats: 10, price: 1 })).status, 400);
    const off = await p.put(`/platform-api/plans/${created.body.data.plan.id}`).send({ active: false });
    assert.equal(off.body.data.plan.active, false);
    const list = await p.get('/platform-api/plans');
    assert.ok(list.body.data.plans.some(x => x.id === created.body.data.plan.id), 'still listed');
    assert.equal((await p.put('/platform-api/plans/no-existe').send({ price: 1 })).status, 404);
});

test('valores generales: se leen con su tipo y se validan al cambiar', async () => {
    const p = as(boss());
    const got = await p.get('/platform-api/settings');
    assert.equal(got.body.data.settings.grace_days, 7);
    assert.deepEqual(got.body.data.settings.payment_methods, ['transferencia', 'efectivo']);
    const ok = await p.put('/platform-api/settings').send({ key: 'grace_days', value: 10 });
    assert.equal(ok.body.data.value, 10);
    assert.equal((await p.put('/platform-api/settings').send({ key: 'grace_days', value: 'diez' })).status, 400);
    assert.equal((await p.put('/platform-api/settings').send({ key: 'no_existe', value: 1 })).status, 400);
});

test('cada cambio queda en la auditoría con el consultorio que afecta', async () => {
    const p = as(boss());
    const orgId = await newOrg(p);
    await p.post(`/platform-api/orgs/${orgId}/payments`).send({ amount: 5, method: 'efectivo', paidThrough: addDays(today(), 5) });
    const rows = db.prepare("SELECT action, entity FROM audit_log WHERE org_id = ? AND entity = 'subscription'").all(orgId);
    assert.ok(rows.length >= 2, 'create + payment are audited');
});

test('un consultorio común no puede tocar la suscripción por su API', async () => {
    const admin = sessionFor('admin');
    const res = await request(app).get('/platform-api/orgs').set('Cookie', admin.cookie);
    assert.equal(res.status, 401);
});

test('anular el último pago con la prueba todavía vigente: vuelve a trial hasta su fecha', async () => {
    const p = as(boss());
    const orgId = await newOrg(p);
    const pay = await p.post(`/platform-api/orgs/${orgId}/payments`).send({ amount: 1, method: 'efectivo', paidThrough: addDays(today(), 30) });
    assert.equal(pay.body.data.subscription.state, 'active');
    const voided = await p.post(`/platform-api/payments/${pay.body.data.payment.id}/void`).send({ reason: 'error de carga' });
    assert.equal(voided.status, 200);
    const ficha = (await p.get(`/platform-api/orgs/${orgId}`)).body.data.subscription;
    assert.equal(ficha.state, 'trial');
    assert.equal(ficha.trialEndsAt, addDays(today(), 14));
});

test('anular el último pago con la prueba ya vencida: queda paused', async () => {
    const p = as(boss());
    const orgId = await newOrg(p);
    db.prepare('UPDATE org_subscriptions SET trial_ends_at = ? WHERE org_id = ?').run(addDays(today(), -1), orgId);
    const pay = await p.post(`/platform-api/orgs/${orgId}/payments`).send({ amount: 1, method: 'efectivo', paidThrough: addDays(today(), 30) });
    assert.equal(pay.body.data.subscription.state, 'active');
    await p.post(`/platform-api/payments/${pay.body.data.payment.id}/void`).send({ reason: 'error de carga' });
    const ficha = (await p.get(`/platform-api/orgs/${orgId}`)).body.data.subscription;
    assert.equal(ficha.state, 'paused');
});

test('anular un pago exige un motivo no vacío (400) y no lo anula si falta', async () => {
    const p = as(boss());
    const orgId = await newOrg(p);
    const pay = await p.post(`/platform-api/orgs/${orgId}/payments`).send({ amount: 1, method: 'efectivo', paidThrough: addDays(today(), 30) });
    const id = pay.body.data.payment.id;
    assert.equal((await p.post(`/platform-api/payments/${id}/void`).send({})).status, 400);
    assert.equal((await p.post(`/platform-api/payments/${id}/void`).send({ reason: '   ' })).status, 400);
    const ficha = (await p.get(`/platform-api/orgs/${orgId}`)).body.data;
    assert.equal(ficha.payments[0].voidedAt, null, 'the payment stays valid');
    assert.equal(ficha.subscription.state, 'active');
});

test('alta con correo nuevo: el contacto queda admin con clave temporal que se muestra una vez', async () => {
    const p = as(boss());
    const email = `Admin.Nuevo${++n}@Ejemplo.com`;
    const res = await p.post('/platform-api/orgs').send({ name: 'Consultorio Admin', contactEmail: email, contactPhone: '0981000000' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const { orgId, adminEmail, temporaryPassword } = res.body.data;
    assert.equal(adminEmail, email.toLowerCase());
    assert.ok(temporaryPassword && temporaryPassword.length >= 12, 'a temporary password comes back');
    const user = auth.checkCredentials(adminEmail, temporaryPassword);
    assert.ok(user, 'the admin can enter with the temporary password');
    assert.equal(user.must_change_password, 1, 'and must change it at the first login');
    assert.equal(auth.membershipsOf(user.id).find(m => m.orgId === orgId).role, 'admin');
    assert.equal((await p.get(`/platform-api/orgs/${orgId}`)).status, 200);
});

test('alta con correo existente: 409 sin confirmar (sin datos de la cuenta); con confirmación solo suma la membresía admin sin tocar la clave', async () => {
    const p = as(boss());
    const existing = auth.createUser({ email: `ya-existe${++n}@ejemplo.com`, name: 'Ya Existe', password: 'clave-de-siempre-1' });
    const sin = await p.post('/platform-api/orgs').send({ name: 'Consultorio Existente', contactEmail: existing.email, contactPhone: '0981' });
    assert.equal(sin.status, 409);
    assert.equal(sin.body.code, 'CUENTA_EXISTENTE');
    assert.doesNotMatch(JSON.stringify(sin.body), /clave|password/i);
    const res = await p.post('/platform-api/orgs').send({ name: 'Consultorio Existente', contactEmail: existing.email, contactPhone: '0981', confirmarCuenta: true });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.temporaryPassword, null, 'no password is created for a known email');
    assert.equal(auth.membershipsOf(existing.id).find(m => m.orgId === res.body.data.orgId).role, 'admin');
    assert.ok(auth.checkCredentials(existing.email, 'clave-de-siempre-1'), 'the password is still the same one');
});

test('alta: si falla la creación del admin, no queda ni el consultorio ni la prueba', async () => {
    const p = as(boss());
    const name = `Consultorio Revertido ${++n}`;
    const original = auth.createUser;
    auth.createUser = () => { throw new Error('falla simulada'); };
    try {
        const res = await p.post('/platform-api/orgs').send({ name, contactEmail: `falla${n}@ejemplo.com`, contactPhone: '0981' });
        assert.notEqual(res.status, 201);
    } finally {
        auth.createUser = original;
    }
    const orgs = db.prepare('SELECT COUNT(*) AS total FROM organizations WHERE name = ?').get(name);
    assert.equal(orgs.total, 0, 'the organization is rolled back with the rest');
    const subs = db.prepare('SELECT COUNT(*) AS total FROM org_subscriptions WHERE contact_email = ?').get(`falla${n}@ejemplo.com`);
    assert.equal(subs.total, 0, 'and so is the trial');
});
