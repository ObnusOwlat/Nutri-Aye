// Suscripciones de cada consultorio, sus pagos y su uso de licencias (migration 31).
// Nothing is deleted: payments are voided, and the state is read from the dates (lib/subscription-state).
const { db } = require('../db/connection');
const { newId, nowIso } = require('../lib/http');
const { record } = require('../audit/log');
const { todayIso, addDays } = require('./portal-dates');
const { effectiveState, graceUntilFor, seatPlan } = require('../lib/subscription-state');
const planRepo = require('./platform-plans');
const settingsRepo = require('./platform-settings');

const stmts = {
    subscription: db.prepare('SELECT * FROM org_subscriptions WHERE org_id = ?'),
    upsert: db.prepare(`
        INSERT INTO org_subscriptions (org_id, plan_id, seats, price, currency, status, trial_ends_at, current_period_end,
            grace_until, contact_email, contact_phone, pending_seats, pending_from, pending_notified_at, notes, updated_at, updated_by)
        VALUES (@orgId, @planId, @seats, @price, @currency, @status, @trialEndsAt, @currentPeriodEnd,
            @graceUntil, @contactEmail, @contactPhone, @pendingSeats, @pendingFrom, @pendingNotifiedAt, @notes, @now, @userId)
        ON CONFLICT (org_id) DO UPDATE SET plan_id = excluded.plan_id, seats = excluded.seats, price = excluded.price,
            currency = excluded.currency, status = excluded.status, trial_ends_at = excluded.trial_ends_at,
            current_period_end = excluded.current_period_end, grace_until = excluded.grace_until,
            contact_email = excluded.contact_email, contact_phone = excluded.contact_phone,
            pending_seats = excluded.pending_seats, pending_from = excluded.pending_from,
            pending_notified_at = excluded.pending_notified_at, updated_at = excluded.updated_at, updated_by = excluded.updated_by
    `),
    // Accesses that take a seat: active portal access of a patient who is still in the consultorio
    seatHolders: db.prepare(`
        SELECT a.id, a.enabled_at AS enabledAt, a.paused_at AS pausedAt, a.paused_reason AS pausedReason,
               p.first_name || ' ' || p.last_name AS patientName
        FROM patient_portal_access a
        JOIN patients p ON p.id = a.patient_id AND p.deactivated_at IS NULL
        WHERE a.org_id = ? AND a.deactivated_at IS NULL
        ORDER BY a.enabled_at
    `),
    payments: db.prepare('SELECT * FROM subscription_payments WHERE org_id = ? ORDER BY paid_at DESC'),
    paymentById: db.prepare('SELECT * FROM subscription_payments WHERE id = ?'),
    insertPayment: db.prepare(`
        INSERT INTO subscription_payments (id, org_id, amount, currency, method, reference, invoice_number,
            period_from, period_to, paid_at, recorded_by)
        VALUES (@id, @orgId, @amount, @currency, @method, @reference, @invoiceNumber, @periodFrom, @periodTo, @now, @userId)
    `),
    voidPayment: db.prepare('UPDATE subscription_payments SET voided_at = ?, voided_by = ? WHERE id = ? AND voided_at IS NULL'),
    lastPeriodEnd: db.prepare('SELECT MAX(period_to) AS end FROM subscription_payments WHERE org_id = ? AND voided_at IS NULL'),
    orgs: db.prepare(`
        SELECT o.id AS org_id, o.name, o.deactivated_at FROM organizations o
        WHERE o.deactivated_at IS NULL ORDER BY o.name
    `),
    usedSeats: db.prepare(`
        SELECT COUNT(*) AS n FROM patient_portal_access a
        JOIN patients p ON p.id = a.patient_id AND p.deactivated_at IS NULL
        WHERE a.org_id = ? AND a.deactivated_at IS NULL AND a.paused_at IS NULL
    `)
};

const subscriptionOf = (orgId) => stmts.subscription.get(orgId) || null;
const usedSeats = (orgId) => stmts.usedSeats.get(orgId).n;

// The state of the consultorio today (the dates are read in Paraguay's calendar)
function stateOf(subscription, now = todayIso()) {
    return effectiveState({ subscription, now });
}

// Rows for the platform's list: every consultorio, with its plan, seats in use and state
function listOrgs() {
    const now = todayIso();
    return stmts.orgs.all().map((org) => {
        const sub = subscriptionOf(org.org_id);
        const plan = sub?.plan_id ? planRepo.getPlan(sub.plan_id) : null;
        const { state, graceUntil, trialEndsAt, currentPeriodEnd } = stateOf(sub, now);
        return {
            orgId: org.org_id, name: org.name, planId: sub?.plan_id ?? null, planName: plan?.name ?? null,
            seats: sub?.seats ?? null, used: usedSeats(org.org_id), state,
            currentPeriodEnd, trialEndsAt, graceUntil,
            pendingSeats: sub?.pending_seats ?? null, pendingFrom: sub?.pending_from ?? null
        };
    });
}

// Upserts the subscription fields given; the rest stay as they were
function saveSubscription(orgId, fields, userId) {
    const current = subscriptionOf(orgId) || {};
    const merged = { ...current, ...fields };
    stmts.upsert.run({
        orgId,
        planId: merged.plan_id ?? null, seats: merged.seats ?? null, price: merged.price ?? null,
        currency: merged.currency ?? 'PYG', status: merged.status,
        trialEndsAt: merged.trial_ends_at ?? null, currentPeriodEnd: merged.current_period_end ?? null,
        graceUntil: merged.grace_until ?? null, contactEmail: merged.contact_email ?? null,
        contactPhone: merged.contact_phone ?? null, pendingSeats: merged.pending_seats ?? null,
        pendingFrom: merged.pending_from ?? null, pendingNotifiedAt: merged.pending_notified_at ?? null,
        notes: merged.notes ?? null, now: nowIso(), userId
    });
    return subscriptionOf(orgId);
}

// Trial for a new consultorio: contact data is required (the platform screen checks it too)
function startTrial(orgId, { contactEmail, contactPhone }, userId) {
    const settings = settingsRepo.getSettings();
    const today = todayIso();
    return saveSubscription(orgId, {
        status: 'trial', seats: Number(settings.trial_seats), currency: settings.default_currency,
        trial_ends_at: addDays(today, Number(settings.trial_days)),
        contact_email: contactEmail, contact_phone: contactPhone
    }, userId);
}

// Changing the plan. A lower seat count does not pause anyone now: it records pending_seats and the date
// (pending_from) from which the excess is paused. Returns the accesses that would be paused on that date.
function changePlan(orgId, { planId, seats, price, currency }, userId) {
    const sub = subscriptionOf(orgId);
    if (!sub) throw new Error('El consultorio no tiene suscripción');
    const settings = settingsRepo.getSettings();
    const plan = planId ? planRepo.getPlan(planId) : null;
    const newSeats = seats ?? plan?.patient_seats ?? null;
    const today = todayIso();
    // Only a cut that leaves someone over the new limit needs a notice
    const lowering = sub.seats != null && newSeats != null && newSeats < sub.seats && usedSeats(orgId) > newSeats;
    const next = saveSubscription(orgId, {
        // While the notice runs the old limit still applies: the new one waits in pending_seats
        plan_id: planId ?? null, seats: lowering ? sub.seats : newSeats, price: price ?? plan?.price ?? null,
        currency: currency ?? plan?.currency ?? settings.default_currency,
        pending_seats: lowering ? newSeats : null,
        pending_from: lowering ? addDays(today, Number(settings.downgrade_notice_days)) : null,
        pending_notified_at: lowering ? nowIso() : null
    }, userId);
    const pendingPause = newSeats == null ? [] : seatPlan({
        accesses: stmts.seatHolders.all(orgId), seats: newSeats, now: today, noticeDays: 0
    }).pause;
    return { subscription: next, pendingPause, noticeFrom: next.pending_from };
}

// Registers a payment ("pagado hasta"). The period starts today or the day after the last one paid.
function recordPayment(orgId, data, userId) {
    const sub = subscriptionOf(orgId);
    if (!sub) throw new Error('El consultorio no tiene suscripción');
    const settings = settingsRepo.getSettings();
    const id = newId();
    const periodFrom = todayIso();
    stmts.insertPayment.run({
        id, orgId, amount: data.amount, currency: data.currency ?? sub.currency, method: data.method,
        reference: data.reference ?? null, invoiceNumber: data.invoiceNumber ?? null,
        periodFrom, periodTo: data.paidThrough, now: nowIso(), userId
    });
    const next = saveSubscription(orgId, {
        // A payment does not lift a suspension made by hand: that one is lifted with setSuspension
        status: sub.status === 'suspended' ? 'suspended' : 'active', current_period_end: data.paidThrough,
        grace_until: graceUntilFor({ currentPeriodEnd: data.paidThrough, graceDays: Number(settings.grace_days) })
    }, userId);
    return { payment: stmts.paymentById.get(id), subscription: next };
}

// A wrong payment is voided, never deleted; the period goes back to the last one still valid
function voidPayment(paymentId, userId) {
    const payment = stmts.paymentById.get(paymentId);
    if (!payment || payment.voided_at) return null;
    stmts.voidPayment.run(nowIso(), userId, paymentId);
    const sub = subscriptionOf(payment.org_id);
    const settings = settingsRepo.getSettings();
    const last = stmts.lastPeriodEnd.get(payment.org_id).end;
    // No paid period left: a trial that has not ended yet comes back until its date; otherwise the state is paused
    const trialStillOn = Boolean(sub.trial_ends_at) && todayIso() <= sub.trial_ends_at;
    const status = sub.status === 'suspended' ? 'suspended' : (last ? 'active' : (trialStillOn ? 'trial' : sub.status));
    saveSubscription(payment.org_id, {
        current_period_end: last, grace_until: last ? graceUntilFor({ currentPeriodEnd: last, graceDays: Number(settings.grace_days) }) : null,
        status
    }, userId);
    return stmts.paymentById.get(paymentId);
}

// Suspends by hand (wins over dates) or lifts it: back to the dates it has
function setSuspension(orgId, suspended, userId) {
    const sub = subscriptionOf(orgId);
    if (!sub) throw new Error('El consultorio no tiene suscripción');
    const status = suspended ? 'suspended' : (sub.current_period_end ? 'active' : 'trial');
    return saveSubscription(orgId, { status }, userId);
}

const payments = (orgId) => stmts.payments.all(orgId);

// Shapes the API returns (camelCase), the same everywhere in /platform-api
const serializeSubscription = (sub, now = todayIso()) => sub && ({
    planId: sub.plan_id, seats: sub.seats, price: sub.price, currency: sub.currency, status: sub.status,
    state: stateOf(sub, now).state, trialEndsAt: sub.trial_ends_at, currentPeriodEnd: sub.current_period_end,
    graceUntil: sub.grace_until, contactEmail: sub.contact_email, contactPhone: sub.contact_phone,
    pendingSeats: sub.pending_seats, pendingFrom: sub.pending_from
});

const serializePayment = (p) => ({
    id: p.id, orgId: p.org_id, amount: p.amount, currency: p.currency, method: p.method, reference: p.reference,
    invoiceNumber: p.invoice_number, periodFrom: p.period_from, periodTo: p.period_to, paidAt: p.paid_at,
    recordedBy: p.recorded_by, voidedAt: p.voided_at
});

// Audit: every write of the platform goes into audit_log with the consultorio it concerns
const audit = (ctx, orgId, action, entityId, changes) => record(
    { orgId, userId: ctx.userId, ip: ctx.ip },
    { action, entity: 'subscription', entityId, changes }
);

module.exports = {
    subscriptionOf, usedSeats, stateOf, listOrgs, saveSubscription, startTrial, changePlan,
    recordPayment, voidPayment, setSuspension, payments, seatHolders: (orgId) => stmts.seatHolders.all(orgId), audit,
    serializeSubscription, serializePayment
};
