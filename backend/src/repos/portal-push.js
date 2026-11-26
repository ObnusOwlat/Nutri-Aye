// Patient portal, reminders (Web Push): who accepts them, the times, and the queue of what is due.
// A subscription belongs to one access. An endpoint that changes hands is revoked and recreated, never
// reassigned. Nothing is deleted: revoking sets revoked_at.
const { db } = require('../db/connection');
const { newId, nowIso, badRequest, HttpError } = require('../lib/http');
const pushEndpoint = require('../lib/push-endpoint'); // through the object: tests replace the DNS check
const { MEAL_TYPES } = require('../constants');
const dates = require('./portal-dates');
const portalMeals = require('./portal-meals');
const planner = require('./planner');
const sender = require('../push/sender');
const { pauseReasonOf } = require('./seat-check');
const { logger } = require('../lib/logger');

const MAX_PHONES = 5;                 // devices with reminders per patient
const LATE_MS = 30 * 60 * 1000;       // a reminder older than this is never sent
const STUCK_MS = 5 * 60 * 1000;       // a claimed reminder that did not finish is released
const BATCH = 20;
const BACKOFF_MIN = [1, 5, 15];       // minutes between attempts (429, 5xx, timeouts)
const TTL_SECONDS = 1800;
const MEAL_NAMES = {
    breakfast: 'desayuno', morning_snack: 'media mañana', lunch: 'almuerzo',
    afternoon_snack: 'merienda', snack: 'colación', dinner: 'cena'
};

const stmts = {
    accessOf: db.prepare(`SELECT a.id, a.org_id, a.patient_id, a.paused_at, a.paused_reason FROM patient_portal_access a
        JOIN patients p ON p.id = a.patient_id AND p.deactivated_at IS NULL AND p.org_id = a.org_id
        WHERE a.id = ? AND a.deactivated_at IS NULL`),
    activeByEndpoint: db.prepare('SELECT id, access_id FROM push_subscriptions WHERE endpoint = ? AND revoked_at IS NULL'),
    activeCount: db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE access_id = ? AND revoked_at IS NULL'),
    insertSub: db.prepare(`INSERT INTO push_subscriptions (id, access_id, endpoint, p256dh, auth, user_agent_hint, created_at, updated_at)
        VALUES (@id, @accessId, @endpoint, @p256dh, @auth, @userAgentHint, @now, @now)`),
    touchSub: db.prepare('UPDATE push_subscriptions SET p256dh = @p256dh, auth = @auth, updated_at = @now WHERE id = @id'),
    revokeSub: db.prepare('UPDATE push_subscriptions SET revoked_at = @now, revoked_reason = @reason WHERE id = @id AND revoked_at IS NULL'),
    revokeByAccess: db.prepare('UPDATE push_subscriptions SET revoked_at = @now, revoked_reason = @reason WHERE access_id = @accessId AND revoked_at IS NULL'),
    revokeByEndpoint: db.prepare(`UPDATE push_subscriptions SET revoked_at = @now, revoked_reason = 'unsubscribed'
        WHERE endpoint = @endpoint AND access_id = @accessId AND revoked_at IS NULL`),
    prefs: db.prepare('SELECT * FROM reminder_prefs WHERE access_id = ?'),
    upsertPrefs: db.prepare(`INSERT INTO reminder_prefs (access_id, enabled, meal_times, quiet_from, quiet_to, updated_at)
        VALUES (@accessId, @enabled, @mealTimes, @quietFrom, @quietTo, @now)
        ON CONFLICT (access_id) DO UPDATE SET enabled = excluded.enabled, meal_times = excluded.meal_times,
            quiet_from = excluded.quiet_from, quiet_to = excluded.quiet_to, updated_at = excluded.updated_at`),
    setWeighDay: db.prepare(`INSERT INTO reminder_prefs (access_id, weigh_day, weigh_time, updated_at)
        VALUES (@accessId, @weighDay, @weighTime, @now)
        ON CONFLICT (access_id) DO UPDATE SET weigh_day = excluded.weigh_day, weigh_time = excluded.weigh_time, updated_at = excluded.updated_at`),
    enabledPrefs: db.prepare(`SELECT p.* FROM reminder_prefs p
        JOIN patient_portal_access a ON a.id = p.access_id AND a.deactivated_at IS NULL AND a.paused_at IS NULL
        WHERE p.enabled = 1`),
    subsOfAccess: db.prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE access_id = ? AND revoked_at IS NULL'),
    insertDelivery: db.prepare(`INSERT OR IGNORE INTO push_deliveries
        (id, subscription_id, kind, local_date, slot, due_at, status, attempts, next_attempt_at, created_at, updated_at)
        VALUES (@id, @subscriptionId, @kind, @localDate, @slot, @dueAt, 'pending', 0, @dueAt, @now, @now)`),
    dueRows: db.prepare(`SELECT id FROM push_deliveries WHERE status = 'pending' AND due_at <= @now AND next_attempt_at <= @now
        ORDER BY due_at LIMIT ${BATCH}`),
    claim: db.prepare(`UPDATE push_deliveries SET status = 'sending', attempts = attempts + 1, updated_at = @now
        WHERE id = @id AND status = 'pending'`),
    delivery: db.prepare(`SELECT d.*, s.endpoint, s.p256dh, s.auth, s.revoked_at AS sub_revoked, s.access_id
        FROM push_deliveries d JOIN push_subscriptions s ON s.id = d.subscription_id WHERE d.id = ?`),
    finish: db.prepare(`UPDATE push_deliveries SET status = @status, last_status_code = @code, next_attempt_at = @next, updated_at = @now
        WHERE id = @id`),
    expireOld: db.prepare(`UPDATE push_deliveries SET status = 'expired', updated_at = @now WHERE status = 'pending' AND due_at < @before`),
    releaseStuck: db.prepare(`UPDATE push_deliveries SET status = 'pending', updated_at = @now WHERE status = 'sending' AND updated_at < @before`)
};

// ---------- phones ----------

// Accepts a phone's subscription. An endpoint that belongs to another access is revoked here and the
// new row created: the same phone, another patient, never an UPSERT that reassigns the row.
function subscribe(session, { endpoint: raw, keys, userAgentHint = null }) {
    const parsed = pushEndpoint.parseEndpoint(raw);
    if (!parsed) throw badRequest('Ese aviso no se puede usar: el servicio de avisos no está permitido');
    const endpoint = parsed.href; // stored normalized: the same form the sender uses
    return db.transaction(() => {
        const now = nowIso();
        const current = stmts.activeByEndpoint.get(endpoint);
        if (current?.access_id === session.accessId) {
            stmts.touchSub.run({ id: current.id, p256dh: keys.p256dh, auth: keys.auth, now });
            return { id: current.id, rebound: false };
        }
        if (current) stmts.revokeSub.run({ id: current.id, now, reason: 'rebind' });
        if (stmts.activeCount.get(session.accessId).n >= MAX_PHONES) {
            throw new HttpError(409, 'Ya tenés el máximo de teléfonos con avisos: desactivá uno', 'LIMIT_REACHED');
        }
        const id = newId();
        stmts.insertSub.run({ id, accessId: session.accessId, endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgentHint, now });
        return { id, rebound: !!current };
    })();
}

// Turns this phone's reminders off (only the session's own subscription)
function unsubscribe(session, raw) {
    const parsed = pushEndpoint.parseEndpoint(raw);
    if (!parsed) return false;
    return stmts.revokeByEndpoint.run({ endpoint: parsed.href, accessId: session.accessId, now: nowIso() }).changes > 0;
}

// The access was disabled or its email changed: every phone stops
function revokeAccess(accessId, reason) {
    return stmts.revokeByAccess.run({ accessId, now: nowIso(), reason }).changes;
}

// ---------- times ----------

const prefsOf = (accessId) => stmts.prefs.get(accessId) || null;

function remindersFor(accessId) {
    const row = prefsOf(accessId);
    return {
        enabled: !!row?.enabled,
        mealTimes: row ? JSON.parse(row.meal_times) : {},
        quietFrom: row?.quiet_from ?? '21:00',
        quietTo: row?.quiet_to ?? '07:00',
        phones: stmts.subsOfAccess.all(accessId).length
    };
}

// The patient's own times: enabled, the time of each meal, and quiet hours
function saveReminders(session, { enabled, mealTimes, quietFrom, quietTo }) {
    const now = nowIso();
    stmts.upsertPrefs.run({
        accessId: session.accessId, enabled: enabled ? 1 : 0, mealTimes: JSON.stringify(mealTimes),
        quietFrom, quietTo, now
    });
    return remindersFor(session.accessId);
}

// The nutricionista sets the weekly weigh-in reminder (weekday 0 = monday, null = none)
function setWeighDay(accessId, { weekday, time }) {
    stmts.setWeighDay.run({ accessId, weighDay: weekday, weighTime: time, now: nowIso() });
}

// ---------- the queue ----------

// Adds today's reminders of every enabled patient with a phone. Idempotent: the unique key of
// push_deliveries makes a second run add nothing. Reminders already more than 30 min late are not added.
function enqueueDue(now = new Date()) {
    const today = dates.todayIso(now);
    const nowText = now.toISOString();
    const lateCut = now.getTime() - LATE_MS;
    let added = 0;
    for (const prefs of stmts.enabledPrefs.all()) {
        const access = stmts.accessOf.get(prefs.access_id);
        if (!access) continue;
        const subs = stmts.subsOfAccess.all(prefs.access_id);
        if (!subs.length) continue;
        const plan = planner.plannerOn({ orgId: access.org_id }, access.patient_id, today);
        const planned = new Set(portalMeals.plannedMealsOn(plan, today).map(m => m.mealType));
        const slots = [];
        const times = JSON.parse(prefs.meal_times || '{}');
        for (const [mealType, hhmm] of Object.entries(times)) {
            if (MEAL_TYPES.includes(mealType) && planned.has(mealType)) slots.push({ kind: 'meal', slot: mealType, hhmm });
        }
        if (prefs.weigh_day !== null && prefs.weigh_time && dates.weekdayOf(today) === prefs.weigh_day) {
            slots.push({ kind: 'weigh', slot: 'weigh', hhmm: prefs.weigh_time });
        }
        for (const sub of subs) {
            for (const s of slots) {
                const dueAt = dates.zonedToUtc(today, s.hhmm);
                if (dueAt.getTime() < lateCut) continue;
                added += stmts.insertDelivery.run({
                    id: newId(), subscriptionId: sub.id, kind: s.kind, localDate: today, slot: s.slot,
                    dueAt: dueAt.toISOString(), now: nowText
                }).changes;
            }
        }
    }
    return added;
}

// The message: generic, without health data (no weight, meal, recipe or name)
function payloadOf(kind, slot) {
    if (kind === 'weigh') return { title: 'Nutri Aye', body: 'Hoy toca anotar tu peso', tag: 'weigh', url: '/portal/' };
    return { title: 'Nutri Aye', body: `Es hora de tu ${MEAL_NAMES[slot] || 'comida'}`, tag: `meal-${slot}`, url: '/portal/' };
}

// Whether the reminder may still go out right now: access, phone, preference, quiet hours, and the meal
// still on today's plan. A reminder that fails any of these is skipped, not sent.
function stillAllowed(row, now) {
    const access = stmts.accessOf.get(row.access_id);
    if (!access || row.sub_revoked) return false;
    // A paused access (licencias) or a consultorio with its subscription closed gets no reminders
    if (pauseReasonOf(access.org_id, access)) return false;
    const prefs = prefsOf(row.access_id);
    if (!prefs?.enabled) return false;
    const minute = dates.minutesOf(now);
    if (quietNow(prefs.quiet_from, prefs.quiet_to, minute)) return false;
    if (row.kind === 'meal') {
        const plan = planner.plannerOn({ orgId: access.org_id }, access.patient_id, row.local_date);
        if (!portalMeals.plannedMealsOn(plan, row.local_date).some(m => m.mealType === row.slot)) return false;
    }
    return true;
}

// Quiet hours in the consultorio's zone; the window may cross midnight (21:00 → 07:00)
function quietNow(from, to, minute) {
    const [fh, fm] = from.split(':').map(Number);
    const [th, tm] = to.split(':').map(Number);
    const start = fh * 60 + fm;
    const end = th * 60 + tm;
    return start <= end ? minute >= start && minute < end : minute >= start || minute < end;
}

function finish(id, status, code, next, now) {
    stmts.finish.run({ id, status, code, next: next ? next.toISOString() : nowIso(), now: nowIso() });
}

// Retry-After: a number of seconds, or an HTTP date. Null when absent or unusable (the backoff applies).
function retryAfterMs(value, now) {
    if (value == null || value === '') return null;
    const seconds = Number(value);
    if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1000 : null;
    const at = Date.parse(String(value));
    return Number.isFinite(at) ? Math.max(0, at - now.getTime()) : null;
}

// What the push service answered. 201/202 sent; 404/410 the phone is gone (revoked); 429, 5xx and no
// answer retry with a wait (Retry-After first); anything else fails without revoking phones.
async function deliverOne(id, now) {
    const row = stmts.delivery.get(id);
    if (!row) return;
    if (!stillAllowed(row, now)) return finish(id, 'skipped', null, null, now);
    // The endpoint is checked again at send time: what was accepted once is not trusted blindly
    if (!pushEndpoint.parseEndpoint(row.endpoint)) return finish(id, 'failed', null, null, now);
    let agent;
    try {
        const url = new URL(row.endpoint);
        agent = pushEndpoint.pinnedAgent(url, await pushEndpoint.publicAddressOf(url));
    } catch {
        logger.warn({ slot: row.slot }, 'Aviso no enviado: el servicio de avisos no resuelve a una dirección pública');
        return finish(id, 'failed', null, null, now);
    }
    const payload = payloadOf(row.kind, row.slot);
    const options = { TTL: TTL_SECONDS, urgency: 'normal', topic: `${row.kind}-${row.slot}`.slice(0, 32), timeout: 10000, agent };
    try {
        const res = await sender.send({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, payload, options);
        return finish(id, 'sent', res?.statusCode ?? 201, null, now);
    } catch (err) {
        const code = err.statusCode ?? null;
        if (code === 404 || code === 410) {
            stmts.revokeSub.run({ id: row.subscription_id, now: nowIso(), reason: 'gone' });
            return finish(id, 'failed', code, null, now);
        }
        if (code === 429 || code >= 500 || code === undefined || code === null) {
            if (row.attempts < BACKOFF_MIN.length + 1) {
                const waitMs = retryAfterMs(err.headers?.['retry-after'], now) ?? BACKOFF_MIN[row.attempts - 1] * 60 * 1000;
                return stmts.finish.run({ id, status: 'pending', code, next: new Date(now.getTime() + waitMs).toISOString(), now: nowIso() });
            }
            return finish(id, 'failed', code, null, now);
        }
        // 400, 401, 403, 413 and the rest: a problem of ours (VAPID, payload). Logged without the endpoint.
        logger.warn({ status: code, kind: row.kind, slot: row.slot }, 'Aviso rechazado por el servicio de avisos');
        return finish(id, 'failed', code, null, now);
    }
}

// Sends what is due. Each reminder is claimed first, so two runs never send the same one; a crash after
// the send and before the mark can repeat one reminder (the policy: at least once, never a silent loss).
// One cycle sends batches until the queue for this moment is empty, or the time budget is spent (the rest waits
// for the next cycle, a minute later). A batch of 20 per minute would expire the reminders of a busy hour.
async function deliverDue(now = new Date(), { budgetMs = 50000 } = {}) {
    const started = Date.now();
    stmts.releaseStuck.run({ now: nowIso(), before: new Date(now.getTime() - STUCK_MS).toISOString() });
    stmts.expireOld.run({ now: nowIso(), before: new Date(now.getTime() - LATE_MS).toISOString() });
    let sent = 0;
    for (;;) {
        const batch = stmts.dueRows.all({ now: now.toISOString() });
        if (!batch.length) break;
        for (const { id } of batch) {
            if (!stmts.claim.run({ id, now: nowIso() }).changes) continue;
            try {
                await deliverOne(id, now);
                sent++;
            } catch (err) {
                logger.error({ err: err.message }, 'Aviso con error inesperado');
                finish(id, 'failed', null, null, now);
            }
        }
        if (Date.now() - started > budgetMs) break;
    }
    return sent;
}

module.exports = {
    subscribe, unsubscribe, revokeAccess, remindersFor, saveReminders, setWeighDay,
    enqueueDue, deliverDue, payloadOf, quietNow, MAX_PHONES
};
