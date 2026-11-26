// Aplica el cupo a los accesos del portal: pausa los que sobran (los últimos activados) y reactiva los pausados
// por cupo cuando hay lugar. Nunca borra nada ni toca los pausados a mano. Lo llaman la API de plataforma
// al cambiar el plan y un timer horario (fechas de aviso vencidas).
const { db } = require('../db/connection');
const { nowIso } = require('../lib/http');
const { logger } = require('../lib/logger');
const { record } = require('../audit/log');
const { seatPlan } = require('../lib/subscription-state');
const { todayIso } = require('./portal-dates');
const subs = require('./subscriptions');

const stmts = {
    pause: db.prepare(`
        UPDATE patient_portal_access SET paused_at = @now, paused_reason = 'quota', paused_by = NULL
        WHERE id = @id AND paused_at IS NULL AND deactivated_at IS NULL
    `),
    reactivate: db.prepare(`
        UPDATE patient_portal_access SET paused_at = NULL, paused_reason = NULL, paused_by = NULL
        WHERE id = @id AND paused_reason = 'quota'
    `),
    orgsWithSubscription: db.prepare('SELECT org_id FROM org_subscriptions')
};

// The seat notice falls due: the new seat count takes effect and the pending fields are cleared
function takeDuePendingSeats(orgId, sub, now) {
    if (sub.pending_seats == null || !sub.pending_from || now < sub.pending_from) return sub.seats;
    subs.saveSubscription(orgId, { seats: sub.pending_seats, pending_seats: null, pending_from: null, pending_notified_at: null }, null);
    return sub.pending_seats;
}

// Pauses or reactivates the accesses of one consultorio so that the seats in use match its limit.
// Returns the plan that was applied ({pause, reactivate, noticeFrom}), or null when there is no limit.
function applySeatLimit(orgId, now = todayIso()) {
    const sub = subs.subscriptionOf(orgId);
    if (!sub) return null;
    const seats = takeDuePendingSeats(orgId, sub, now);
    if (seats == null) return null;
    const plan = seatPlan({ accesses: subs.seatHolders(orgId), seats, now, noticeDays: 0 });
    const at = nowIso();
    for (const id of plan.pause) stmts.pause.run({ id, now: at });
    for (const id of plan.reactivate) stmts.reactivate.run({ id });
    if (plan.pause.length || plan.reactivate.length) {
        record({ orgId, userId: null, ip: null }, {
            action: 'update', entity: 'subscription', entityId: orgId,
            changes: { paused_by_quota: [null, plan.pause], reactivated_by_quota: [null, plan.reactivate] }
        });
    }
    return plan;
}

// Every consultorio with a subscription (the timer calls this hourly)
function applyDueSeatLimits(now = todayIso()) {
    return stmts.orgsWithSubscription.all().map(({ org_id }) => ({ orgId: org_id, ...applySeatLimit(org_id, now) }));
}

// Hourly, like the daily backup: unref so it never keeps the process alive
function startSeatLimitTimer() {
    const timer = setInterval(() => {
        try { applyDueSeatLimits(); } catch (err) { logger.error({ err: err.message }, 'Cupo de licencias'); }
    }, 60 * 60 * 1000);
    timer.unref();
    return timer;
}

module.exports = { applySeatLimit, applyDueSeatLimits, startSeatLimitTimer };
