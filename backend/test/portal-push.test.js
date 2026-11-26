// Patient portal, reminders (Web Push). VAPID keys are generated here, in memory, for the tests only.
// The sender is a fake (no message leaves the test) and the DNS check is replaced (no network).
const webpush = require('web-push');
const vapid = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
process.env.VAPID_SUBJECT = 'mailto:consultorio@ejemplo.com';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const request = require('supertest');
const { db } = require('./helpers');
const { api, admin } = require('./portal-helpers');
const { app } = require('../server');
const { enabledLogin, patientWithWeek, TODAY, todayKey } = require('./portal-helpers');
const push = require('../src/repos/portal-push');
const pushEndpoint = require('../src/lib/push-endpoint');
const sender = require('../src/push/sender');
const dates = require('../src/repos/portal-dates');
const portal = require('../src/repos/portal');

// Fake push service: records each send, answers 201 unless told otherwise
// Errors are per phone: a reminder left pending by an earlier test must not take another test's error
let sent = [];
const failures = new Map(); // endpoint -> the error its next send gets
sender.setSenderForTests(async (subscription, payload, options) => {
    sent.push({ subscription, payload, options });
    const error = failures.get(subscription.endpoint);
    if (error) { failures.delete(subscription.endpoint); throw error; }
    return { statusCode: 201 };
});
// No DNS in the tests: every host answers a public address, except where a test says otherwise
const realPublicAddressOf = pushEndpoint.publicAddressOf;
const stubPublicAddressOf = async () => '93.184.216.34';
pushEndpoint.publicAddressOf = stubPublicAddressOf;

const GOOD = 'https://fcm.googleapis.com/fcm/send/';
const keysOf = () => ({ p256dh: crypto.randomBytes(65).toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') });
const endpointOf = (tag) => `${GOOD}${tag}-${Math.random().toString(36).slice(2, 10)}`;
const subscribe = (cookie, endpoint) => request(app).put('/portal-api/push/subscription').set('Cookie', cookie).send({ endpoint, keys: keysOf() });
const reminders = (cookie, body) => request(app).put('/portal-api/reminders').set('Cookie', cookie).send(body);
const accessIdOf = (patientId) => db.prepare('SELECT id FROM patient_portal_access WHERE patient_id = ?').get(patientId).id;
const at = (hhmm) => dates.zonedToUtc(TODAY, hhmm);
const sentTo = (endpoint) => sent.filter(s => s.subscription.endpoint === endpoint);
const plusMinutes = (date, min) => new Date(date.getTime() + min * 60000);

test('la clave pública sale del servidor; un servicio de avisos que no está en la lista no se acepta', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'push-clave@ejemplo.com');
    const key = await request(app).get('/portal-api/push/key').set('Cookie', cookie);
    assert.equal(key.body.data.publicKey, vapid.publicKey);
    const refused = await subscribe(cookie, 'https://ejemplo.com/aviso');
    assert.equal(refused.status, 400);
    const sneaky = await subscribe(cookie, 'https://fcm.googleapis.com@169.254.169.254/latest');
    assert.equal(sneaky.status, 400, 'el usuario en la URL no pasa');
    const ok = await subscribe(cookie, endpointOf('ok'));
    assert.equal(ok.status, 200);
});

test('un mismo teléfono que pasa a otro paciente revoca la fila vieja: nunca se reasigna', async () => {
    const first = await patientWithWeek();
    const second = await patientWithWeek();
    const cookieA = await enabledLogin(first.patient.id, 'dueno-a@ejemplo.com');
    const cookieB = await enabledLogin(second.patient.id, 'dueno-b@ejemplo.com');
    const endpoint = endpointOf('mismo-telefono');
    await subscribe(cookieA, endpoint);
    const moved = await subscribe(cookieB, endpoint);
    assert.equal(moved.body.data.rebound, true);
    const rows = db.prepare('SELECT access_id, revoked_reason FROM push_subscriptions WHERE endpoint = ? ORDER BY created_at').all(endpoint);
    assert.equal(rows.length, 2, 'la fila vieja queda como historia');
    assert.equal(rows[0].access_id, accessIdOf(first.patient.id));
    assert.equal(rows[0].revoked_reason, 'rebind');
    assert.equal(rows[1].access_id, accessIdOf(second.patient.id));
    assert.equal(rows.filter(r => r.revoked_reason === null).length, 1, 'solo una fila activa');
});

test('desactivar el acceso o cambiar el email corta todos los teléfonos del paciente', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'corte-avisos@ejemplo.com');
    await subscribe(cookie, endpointOf('corte'));
    await api().delete(`/api/patients/${patient.id}/portal`);
    const reasons = db.prepare('SELECT revoked_reason FROM push_subscriptions WHERE access_id = ?').all(accessIdOf(patient.id)).map(r => r.revoked_reason);
    assert.deepEqual(reasons, ['access-off']);
});

test('la cola: una comida planificada se encola una sola vez, aunque el programador corra dos veces', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'cola-unica@ejemplo.com');
    await subscribe(cookie, endpointOf('cola'));
    const saved = await reminders(cookie, { enabled: true, mealTimes: { lunch: '12:00' } });
    assert.equal(saved.status, 200);
    const now = plusMinutes(at('12:00'), 2);
    assert.equal(push.enqueueDue(now), 1);
    assert.equal(push.enqueueDue(now), 0, 'la segunda corrida no agrega nada');
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM push_deliveries WHERE kind = 'meal' AND slot = 'lunch' AND local_date = ?").get(TODAY).n, 1);
});

test('un aviso sale a su hora, con un mensaje genérico sin datos de salud, y queda como enviado', async () => {
    const { patient, recipe } = await patientWithWeek({ firstName: 'Confidencial' });
    const cookie = await enabledLogin(patient.id, 'envio-aviso@ejemplo.com');
    const ep = endpointOf('envio');
    await subscribe(cookie, ep);
    await reminders(cookie, { enabled: true, mealTimes: { lunch: '12:00' } });
    push.enqueueDue(plusMinutes(at('12:00'), 1));
    sent = [];
    await push.deliverDue(plusMinutes(at('12:00'), 1));
    assert.equal(sentTo(ep).length, 1);
    const body = JSON.stringify(sentTo(ep)[0].payload);
    assert.equal(sentTo(ep)[0].payload.body, 'Es hora de tu almuerzo');
    assert.ok(!body.includes('Confidencial') && !body.includes('Arroz con verduras'), 'sin nombre ni receta');
    assert.equal(sentTo(ep)[0].options.TTL, 1800);
    const row = db.prepare("SELECT status FROM push_deliveries WHERE subscription_id IN (SELECT id FROM push_subscriptions WHERE access_id = ?)").get(accessIdOf(patient.id));
    assert.equal(row.status, 'sent');
});

// Each answer of the push service, for one reminder
async function oneReminder(name, error) {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, `resp-${name}@ejemplo.com`);
    const ep = endpointOf(name);
    await subscribe(cookie, ep);
    await reminders(cookie, { enabled: true, mealTimes: { lunch: '12:00' } });
    push.enqueueDue(plusMinutes(at('12:00'), 1));
    if (error) failures.set(ep, error);
    const sub = db.prepare('SELECT id FROM push_subscriptions WHERE access_id = ?').get(accessIdOf(patient.id));
    const delivery = () => db.prepare('SELECT status, last_status_code, next_attempt_at, attempts FROM push_deliveries WHERE subscription_id = ?').get(sub.id);
    const subRevoked = () => db.prepare('SELECT revoked_reason FROM push_subscriptions WHERE id = ?').get(sub.id).revoked_reason;
    return { delivery, subRevoked, endpoint: ep, now: plusMinutes(at('12:00'), 1), run: (when) => push.deliverDue(when) };
}

const httpError = (statusCode, headers = {}) => Object.assign(new Error(`status ${statusCode}`), { statusCode, headers });

test('404 y 410: el teléfono ya no existe; se revoca y el aviso queda fallido', async () => {
    for (const code of [404, 410]) {
        const r = await oneReminder(`gone${code}`, httpError(code));
        await r.run(r.now);
        assert.equal(r.delivery().status, 'failed');
        assert.equal(r.subRevoked(), 'gone');
    }
});

test('429 con Retry-After: reintenta después de la espera que indica el servicio', async () => {
    const r = await oneReminder('retry429', httpError(429, { 'retry-after': '120' }));
    await r.run(r.now);
    const d = r.delivery();
    assert.equal(d.status, 'pending');
    assert.equal(d.last_status_code, 429);
    assert.equal(new Date(d.next_attempt_at).getTime(), r.now.getTime() + 120000);
});

test('503 sin Retry-After: espera 1 minuto y, al cuarto intento, queda fallido', async () => {
    const r = await oneReminder('retry503', httpError(503));
    await r.run(r.now);
    assert.equal(r.delivery().status, 'pending');
    assert.equal(new Date(r.delivery().next_attempt_at).getTime(), r.now.getTime() + 60000);
    // Each retry happens when the queue says it is due (1, 5 and 15 minutes): the fourth attempt is still
    // inside the 30-minute window, so the answer is the service's, not 'expired'
    for (let i = 0; i < 3; i++) {
        failures.set(r.endpoint, httpError(503));
        await r.run(new Date(r.delivery().next_attempt_at));
    }
    assert.equal(r.delivery().status, 'failed', 'cuatro intentos y se rinde');
    assert.equal(r.delivery().attempts, 4);
});

test('400: un problema de nuestro lado (clave o mensaje) falla el aviso sin revocar el teléfono', async () => {
    const r = await oneReminder('bad400', httpError(400));
    await r.run(r.now);
    assert.equal(r.delivery().status, 'failed');
    assert.equal(r.delivery().last_status_code, 400);
    assert.equal(r.subRevoked(), null, 'el teléfono sigue activo');
});

test('lo que venció antes de salir no se envía: a los 30 minutos queda vencido', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'vencido@ejemplo.com');
    const ep = endpointOf('vencido');
    await subscribe(cookie, ep);
    await reminders(cookie, { enabled: true, mealTimes: { lunch: '12:00' } });
    push.enqueueDue(plusMinutes(at('12:00'), 1));
    sent = [];
    await push.deliverDue(plusMinutes(at('12:00'), 90));
    assert.equal(sentTo(ep).length, 0);
    const row = db.prepare('SELECT status FROM push_deliveries WHERE subscription_id IN (SELECT id FROM push_subscriptions WHERE access_id = ?)').get(accessIdOf(patient.id));
    assert.equal(row.status, 'expired');
});

test('horas de silencio: 23:30 y 06:59 caen en el silencio, 12:00 y 07:00 no', () => {
    assert.equal(push.quietNow('21:00', '07:00', 23 * 60 + 30), true);
    assert.equal(push.quietNow('21:00', '07:00', 6 * 60 + 59), true);
    assert.equal(push.quietNow('21:00', '07:00', 12 * 60), false);
    assert.equal(push.quietNow('21:00', '07:00', 7 * 60), false);
});

test('un aviso que cae en silencio se omite al enviar, no se manda', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'silencio@ejemplo.com');
    const ep = endpointOf('silencio');
    await subscribe(cookie, ep);
    await reminders(cookie, { enabled: true, mealTimes: { lunch: '12:00' }, quietFrom: '11:00', quietTo: '13:00' });
    push.enqueueDue(plusMinutes(at('12:00'), 1));
    sent = [];
    await push.deliverDue(plusMinutes(at('12:00'), 1));
    assert.equal(sentTo(ep).length, 0);
    const row = db.prepare('SELECT status FROM push_deliveries WHERE subscription_id IN (SELECT id FROM push_subscriptions WHERE access_id = ?)').get(accessIdOf(patient.id));
    assert.equal(row.status, 'skipped');
});

test('la comida que sale del plan antes del aviso no se envía', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'sale-plan@ejemplo.com');
    const ep = endpointOf('sale');
    await subscribe(cookie, ep);
    await reminders(cookie, { enabled: true, mealTimes: { lunch: '12:00' } });
    push.enqueueDue(plusMinutes(at('12:00'), 1));
    // Quitar una comida desactiva sus elementos (como el servidor al guardar la semana); el espejo sale con ellos
    db.prepare('UPDATE week_planner_items SET deactivated_at = ? WHERE planner_id IN (SELECT id FROM week_planner WHERE patient_id = ?)').run(new Date().toISOString(), patient.id);
    db.prepare('DELETE FROM week_planner_meals WHERE planner_id IN (SELECT id FROM week_planner WHERE patient_id = ?)').run(patient.id);
    sent = [];
    await push.deliverDue(plusMinutes(at('12:00'), 1));
    assert.equal(sentTo(ep).length, 0);
});

test('el aviso del peso sale el día que fija la nutricionista, y solo ese día', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'peso-aviso@ejemplo.com');
    const ep = endpointOf('peso');
    await subscribe(cookie, ep);
    await reminders(cookie, { enabled: true, mealTimes: {} });
    const weekday = dates.weekdayOf(TODAY);
    const res = await request(app).put(`/api/patients/${patient.id}/portal/weigh-day`).set('Cookie', admin.cookie).send({ weekday, time: '08:00' });
    assert.equal(res.status, 200);
    assert.equal(push.enqueueDue(plusMinutes(at('08:00'), 1)), 1);
    sent = [];
    await push.deliverDue(plusMinutes(at('08:00'), 1));
    assert.equal(sentTo(ep)[0].payload.body, 'Hoy toca anotar tu peso');
});

test('el aviso del peso no lo puede fijar el portal ni una recepción', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'peso-no-portal@ejemplo.com');
    const portalTry = await request(app).put(`/api/patients/${patient.id}/portal/weigh-day`).set('Cookie', cookie).send({ weekday: 1, time: '08:00' });
    assert.equal(portalTry.status, 401);
});

test('las tres tablas de avisos no van al respaldo', () => {
    const { TABLES } = require('../src/backup/tables');
    const names = TABLES.map(t => t.name);
    for (const t of ['push_subscriptions', 'reminder_prefs', 'push_deliveries']) assert.ok(!names.includes(t), t);
});

test('el portal no tiene avisos si el servidor no tiene las claves: 404', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'sin-claves@ejemplo.com');
    const saved = process.env.VAPID_PUBLIC_KEY;
    const original = sender.isConfigured;
    sender.isConfigured = () => false;
    try {
        assert.equal((await request(app).get('/portal-api/push/key').set('Cookie', cookie)).status, 404);
    } finally {
        sender.isConfigured = original;
        process.env.VAPID_PUBLIC_KEY = saved;
    }
});

test('el envío va con un agente que solo conecta a la IP validada', async () => {
    const r = await oneReminder('agente');
    sent = [];
    await r.run(r.now);
    const agent = sentTo(r.endpoint)[0].options.agent;
    assert.ok(agent instanceof require('https').Agent, 'el remitente recibe un https.Agent');
    const got = await new Promise((resolve) => agent.options.lookup('cualquiera.ejemplo', {}, (err, address) => resolve(address)));
    assert.equal(got, '93.184.216.34', 'la conexión va a la IP validada, no a lo que diga el DNS después');
});

test('si el DNS responde una dirección privada, el aviso no sale y queda fallido', async () => {
    const r = await oneReminder('dnsprivado');
    const dns = require('dns').promises;
    const originalLookup = dns.lookup;
    pushEndpoint.publicAddressOf = realPublicAddressOf;
    dns.lookup = async () => [{ address: '10.0.0.5', family: 4 }];
    sent = [];
    try {
        await r.run(r.now);
    } finally {
        dns.lookup = originalLookup;
        pushEndpoint.publicAddressOf = stubPublicAddressOf;
    }
    assert.equal(sentTo(r.endpoint).length, 0, 'ninguna conexión con una dirección privada');
    assert.equal(r.delivery().status, 'failed');
    assert.equal(r.subRevoked(), null, 'el teléfono no se revoca por esto');
});

test('el agente se niega a fijar una dirección privada, y el lookup de todas las respuestas también', () => {
    const url = new URL('https://fcm.googleapis.com/x');
    assert.throws(() => pushEndpoint.pinnedAgent(url, '10.0.0.5'));
    assert.throws(() => pushEndpoint.pinnedAgent(url, '127.0.0.1'));
    const agent = pushEndpoint.pinnedAgent(url, '93.184.216.34');
    agent.options.lookup('x', { all: true }, (err, list) => {
        assert.deepEqual(list, [{ address: '93.184.216.34', family: 4 }]);
    });
});


// ---------- review of stage 2C: endpoint forms, address ranges, batches, Retry-After, sign-out ----------

test('solo la forma canónica del endpoint pasa: los trucos de análisis y de host no', () => {
    const { parseEndpoint } = pushEndpoint;
    assert.ok(parseEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
    assert.ok(parseEndpoint('https://fcm.googleapis.com:443/fcm/send/abc'), 'el puerto por defecto escrito explícito');
    assert.ok(parseEndpoint('https://db5p.notify.windows.com/w/?x=1'));
    const refused = [
        'https://127.0.0.1;.db5p.notify.windows.com/x',   // WHATWG and url.parse disagree on the host
        'https:fcm.googleapis.com/fcm/send/x',           // sin //
        'https://fcm.googleapis.com:0443/x',              // puerto escrito con ceros
        'https://fcm.googleapis.com:8443/x',
        'https://fcm.googleapis.com@169.254.169.254/',   // usuario en la URL
        'https://ｆcm.googleapis.com/x',              // punto o letra de ancho completo
        'https://notify.windows.com/x',
        'https://notify.windows.com.evil.com/x',
        'http://fcm.googleapis.com/x'
    ];
    for (const raw of refused) assert.equal(parseEndpoint(raw), null, raw);
});

test('la dirección guardada es la normalizada, y dar de baja usa la misma forma', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'normaliza@ejemplo.com');
    const raw = 'https://fcm.googleapis.com:443/fcm/send/normalizada-' + Math.random().toString(36).slice(2, 8);
    await subscribe(cookie, raw);
    const stored = db.prepare('SELECT endpoint FROM push_subscriptions WHERE access_id = ?').get(accessIdOf(patient.id)).endpoint;
    assert.equal(stored, new URL(raw).href);
    const removed = await request(app).delete('/portal-api/push/subscription').set('Cookie', cookie).send({ endpoint: raw });
    assert.equal(removed.body.data.removed, true);
});

test('las direcciones de rango reservado o con IPv4 dentro no son públicas', () => {
    for (const ip of ['::127.0.0.1', '::a9fe:a9fe', '64:ff9b::1', '2002::1', 'fec0::1', '198.18.0.1', '100::1', '10.1.2.3', '127.0.0.1', '169.254.1.1', '::1', 'fd00::1']) {
        assert.equal(pushEndpoint.isPublicAddress(ip), false, ip);
    }
    assert.equal(pushEndpoint.isPublicAddress('8.8.8.8'), true);
    assert.equal(pushEndpoint.isPublicAddress('2606:4700::1111'), true);
});

test('un ciclo vacía la cola en lotes de 20, no de a uno por minuto', async () => {
    const { patient } = await patientWithWeek();
    const cookie = await enabledLogin(patient.id, 'lotes@ejemplo.com');
    const ep = endpointOf('lotes');
    await subscribe(cookie, ep);
    await reminders(cookie, { enabled: true, mealTimes: {} });
    const sub = db.prepare('SELECT id FROM push_subscriptions WHERE endpoint = ?').get(new URL(ep).href);
    const due = plusMinutes(at('12:00'), 1).toISOString();
    // weigh-in reminders: they do not depend on the plan, so only the queue and the batch size are under test
    for (let i = 0; i < 45; i++) {
        db.prepare(`INSERT INTO push_deliveries (id, subscription_id, kind, local_date, slot, due_at, status, attempts, next_attempt_at, created_at, updated_at)
            VALUES (?, ?, 'weigh', ?, 'weigh', ?, 'pending', 0, ?, ?, ?)`).run(`lot-${i}-${sub.id}`, sub.id, `2000-01-${String(i + 1).padStart(2, '0')}`, due, due, due, due);
    }
    sent = [];
    await push.deliverDue(plusMinutes(at('12:00'), 2));
    assert.equal(sentTo(ep).length, 45, 'todos los que vencen a la misma hora salen en el mismo ciclo');
});

test('Retry-After con fecha HTTP: espera hasta esa fecha', async () => {
    const r = await oneReminder('retryfecha', Object.assign(new Error('x'), { statusCode: 429, headers: { 'retry-after': new Date(Date.parse(new Date(0).toISOString()) + 0).toUTCString() } }));
    const when = r.now;
    failures.set(r.endpoint, Object.assign(new Error('x'), { statusCode: 429, headers: { 'retry-after': new Date(when.getTime() + 90 * 1000).toUTCString() } }));
    await r.run(when);
    const next = new Date(r.delivery().next_attempt_at).getTime();
    assert.ok(Math.abs(next - (when.getTime() + 90 * 1000)) < 1500, 'la espera es la fecha indicada (con el redondeo a segundos del formato)');
});
