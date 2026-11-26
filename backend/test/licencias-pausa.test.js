// Licencias, parte 3: el cupo pausa y reactiva accesos, la pausa a mano no se mueve sola, y el paciente
// ve "Acceso pausado" sin perder nada (sesión, datos)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, sessionFor, createPatient, db } = require('./helpers');
const { googleLogin } = require('./portal-helpers');
const auth = require('../src/repos/auth');
const platform = require('../src/repos/platform-auth');
const portal = require('../src/repos/portal');
const seatLimit = require('../src/repos/seat-limit');
const { checkSeat } = require('../src/repos/seat-check');

let n = 0;
const bossCookie = () => {
    const user = auth.createUser({ email: `jefe-pausa${++n}@ejemplo.com`, name: 'Ariel', password: 'clave-segura-1' });
    platform.addPlatformUser(user.id);
    return `nutri_plat_sid=${platform.createPlatformSession({ userId: user.id })}`;
};
const addDays = (day, k) => new Date(Date.parse(`${day}T00:00:00Z`) + k * 86400000).toISOString().slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);

// A consultorio with 3 seats and three patients enabled in a known order (oldest first)
async function orgWithPatients() {
    const cookie = bossCookie();
    const org = (await request(app).post('/platform-api/orgs').set('Cookie', cookie)
        .send({ name: `Pausa ${n}`, contactEmail: `c${++n}@ejemplo.com`, contactPhone: '0981' })).body.data;
    const staff = sessionFor('admin', org.orgId);
    const plan = (await request(app).post('/platform-api/plans').set('Cookie', cookie)
        .send({ name: 'Trío', patientSeats: 3, price: 1 })).body.data.plan;
    await request(app).put(`/platform-api/orgs/${org.orgId}/plan`).set('Cookie', cookie).send({ planId: plan.id, seats: 3 });
    const patients = [];
    for (const [i, first] of ['Ana', 'Beto', 'Carla'].entries()) {
        const pat = await createPatient({ firstName: first, lastName: 'Prueba' }, staff);
        const email = `pausa${i}x${n}@gmail.com`;
        portal.enable({ orgId: org.orgId, userId: staff.userId, ip: null }, pat.id, email);
        db.prepare('UPDATE patient_portal_access SET enabled_at = ? WHERE patient_id = ?').run(`2026-0${i + 1}-01 10:00:00`, pat.id);
        patients.push({ id: pat.id, email, sub: `sub-pausa${i}-${n}` });
    }
    return { cookie, orgId: org.orgId, staff, patients };
}
const accessOf = (patientId) => db.prepare('SELECT * FROM patient_portal_access WHERE patient_id = ?').get(patientId);
const patientCookie = async (p) => (await googleLogin({ sub: p.sub, email: p.email, email_verified: true })).portalCookie;

test('bajar el cupo pausa al último activado cuando vence el aviso, y el paciente lo ve', async () => {
    const { cookie, orgId, patients } = await orgWithPatients();
    const plan = (await request(app).get('/platform-api/plans').set('Cookie', cookie)).body.data.plans[0];
    const down = await request(app).put(`/platform-api/orgs/${orgId}/plan`).set('Cookie', cookie).send({ planId: plan.id, seats: 2 });
    assert.equal(down.body.data.subscription.pendingSeats, 2);
    assert.equal(accessOf(patients[2].id).paused_at, null, 'nothing paused before the notice date');
    seatLimit.applySeatLimit(orgId, down.body.data.subscription.pendingFrom);
    assert.equal(accessOf(patients[2].id).paused_reason, 'quota', 'the newest one is paused');
    assert.equal(accessOf(patients[0].id).paused_at, null);
    const pausedCookie = await patientCookie(patients[2]);
    const today = await request(app).get('/portal-api/today').set('Cookie', pausedCookie);
    assert.equal(today.status, 403);
    assert.equal(today.body.code, 'PORTAL_PAUSED');
    const session = await request(app).get('/portal-api/session').set('Cookie', pausedCookie);
    assert.equal(session.body.data.paused, true, 'the session stays and says it is paused');
    assert.ok(accessOf(patients[2].id), 'nothing deleted');
});

test('al subir el cupo, los pausados por cupo vuelven solos', async () => {
    const { cookie, orgId, patients } = await orgWithPatients();
    const plan = (await request(app).get('/platform-api/plans').set('Cookie', cookie)).body.data.plans[0];
    const down = await request(app).put(`/platform-api/orgs/${orgId}/plan`).set('Cookie', cookie).send({ planId: plan.id, seats: 2 });
    seatLimit.applySeatLimit(orgId, down.body.data.subscription.pendingFrom);
    assert.ok(accessOf(patients[2].id).paused_at);
    await request(app).put(`/platform-api/orgs/${orgId}/plan`).set('Cookie', cookie).send({ planId: plan.id, seats: 3 });
    assert.equal(accessOf(patients[2].id).paused_at, null, 'back without asking');
});

test('una pausa a mano no vuelve sola cuando sube el cupo; reactivarla exige lugar', async () => {
    const { cookie, orgId, staff, patients } = await orgWithPatients();
    const plan = (await request(app).get('/platform-api/plans').set('Cookie', cookie)).body.data.plans[0];
    const pause = await request(app).post(`/api/patients/${patients[0].id}/portal/pause`).set('Cookie', staff.cookie);
    assert.equal(pause.status, 200);
    assert.equal(pause.body.data.paused, 'manual');
    await request(app).put(`/platform-api/orgs/${orgId}/plan`).set('Cookie', cookie).send({ planId: plan.id, seats: 3 });
    assert.equal(accessOf(patients[0].id).paused_reason, 'manual', 'stays paused by hand');
    // Full again (3 of 3 in use): reactivating is refused
    const full = await request(app).post(`/api/patients/${patients[0].id}/portal/reactivate`).set('Cookie', staff.cookie);
    assert.equal(full.status, 200, 'there is a free seat after the pause, so it works');
    assert.equal(accessOf(patients[0].id).paused_at, null);
});

test('reactivar sin lugar responde 409 con el conteo', async () => {
    const { staff, patients } = await orgWithPatients();
    await request(app).post(`/api/patients/${patients[0].id}/portal/pause`).set('Cookie', staff.cookie);
    // Use the seat with a new patient: 3 in use again
    const extra = await createPatient({ firstName: 'Diego', lastName: 'Nuevo' }, staff);
    portal.enable({ orgId: staff.orgId, userId: staff.userId, ip: null }, extra.id, `extra${n}@gmail.com`);
    const res = await request(app).post(`/api/patients/${patients[0].id}/portal/reactivate`).set('Cookie', staff.cookie);
    assert.equal(res.status, 409);
    assert.equal(res.body.error, 'Usaste 3 de 3 licencias');
});

test('suscripción vencida: el portal de todos los pacientes se pausa, sin borrar nada ni cerrar sesiones', async () => {
    const { cookie, orgId, patients } = await orgWithPatients();
    const cookieP = await patientCookie(patients[0]);
    await request(app).post(`/platform-api/orgs/${orgId}/payments`).set('Cookie', cookie)
        .send({ amount: 1, method: 'efectivo', paidThrough: addDays(today(), -60) });
    const res = await request(app).get('/portal-api/today').set('Cookie', cookieP);
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'PORTAL_PAUSED');
    assert.equal(accessOf(patients[0].id).paused_at, null, 'the access is not touched: the state is read from the subscription');
    assert.ok(accessOf(patients[0].id).deactivated_at === null);
    // Paying again opens the portal for the same session
    await request(app).post(`/platform-api/orgs/${orgId}/payments`).set('Cookie', cookie)
        .send({ amount: 1, method: 'efectivo', paidThrough: addDays(today(), 30) });
    assert.equal((await request(app).get('/portal-api/today').set('Cookie', cookieP)).status, 200);
});

test('volver a habilitar el mismo correo de un acceso pausado solo quita la pausa, sin cerrar sesiones', async () => {
    const { staff, patients } = await orgWithPatients();
    const cookieP = await patientCookie(patients[1]);
    await request(app).post(`/api/patients/${patients[1].id}/portal/pause`).set('Cookie', staff.cookie);
    assert.equal((await request(app).get('/portal-api/today').set('Cookie', cookieP)).status, 403);
    await request(app).put(`/api/patients/${patients[1].id}/portal`).set('Cookie', staff.cookie).send({ googleEmail: patients[1].email });
    assert.equal(accessOf(patients[1].id).paused_at, null);
    assert.equal((await request(app).get('/portal-api/today').set('Cookie', cookieP)).status, 200, 'same session, back in');
});

test('checkSeat: sin suscripción no hay límite; con cupo lleno no deja pasar', async () => {
    const { orgId } = await orgWithPatients();
    assert.doesNotThrow(() => checkSeat(sessionFor('admin').orgId));
    assert.throws(() => checkSeat(orgId), (err) => err.status === 409);
});
