// Platform (Ariel): plan y cupo, pagos ("pagado hasta"), suspensión, catálogo de planes y valores generales.
// Contract: ~/.claude/plans/licencias-contrato.md.
const express = require('express');
const auth = require('../repos/auth');
const subs = require('../repos/subscriptions');
const plans = require('../repos/platform-plans');
const seatLimit = require('../repos/seat-limit');
const settings = require('../repos/platform-settings');
const { db } = require('../db/connection');
const { HttpError, badRequest, notFound, conflict } = require('../lib/http');

const router = express.Router();

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (v) => typeof v === 'string' && DATE.test(v) && !Number.isNaN(Date.parse(v));
const ctxOf = (req) => ({ userId: req.platform.userId, ip: req.ip });

const orgOr404 = (orgId) => auth.getOrganization(orgId) || (() => { throw notFound('Consultorio'); })();

// Plan and seats. Lowering the seats records pending_seats; nobody is paused in this request.
router.put('/platform-api/orgs/:orgId/plan', (req, res) => {
    const org = orgOr404(req.params.orgId);
    const { planId = null, seats = null, price = null, currency = null } = req.body || {};
    if (planId !== null && !plans.getPlan(planId)) throw badRequest('Plan no encontrado');
    if (seats !== null && (!Number.isInteger(seats) || seats < 0)) throw badRequest('Las licencias tienen que ser un número entero, cero o más');
    if (price !== null && (!Number.isInteger(price) || price < 0)) throw badRequest('El precio tiene que ser un número entero, cero o más');
    if (!subs.subscriptionOf(org.id)) throw conflict('El consultorio no tiene suscripción: iniciá la prueba o registrá un pago primero');
    const before = subs.subscriptionOf(org.id);
    const result = db.transaction(() => {
        const out = subs.changePlan(org.id, { planId, seats, price, currency }, req.platform.userId);
        // A higher limit takes back the patients paused for quota; a lower one waits for its notice date
        const applied = seatLimit.applySeatLimit(org.id);
        subs.audit(ctxOf(req), org.id, 'update', org.id, {
            plan_id: [before.plan_id, out.subscription.plan_id], seats: [before.seats, out.subscription.seats]
        });
        return { ...out, applied };
    })();
    res.json({
        success: true,
        data: {
            subscription: subs.serializeSubscription(result.subscription),
            pausedNow: result.applied?.pause ?? [],
            pendingPause: result.pendingPause,
            noticeFrom: result.noticeFrom
        }
    });
});

// A payment: "pagado hasta" sets the end of the period and the grace after it
router.post('/platform-api/orgs/:orgId/payments', (req, res) => {
    const org = orgOr404(req.params.orgId);
    const { amount, currency, method, reference, invoiceNumber, paidThrough } = req.body || {};
    if (!Number.isInteger(amount) || amount <= 0) throw badRequest('El monto tiene que ser un entero mayor que cero');
    if (typeof method !== 'string' || !method.trim()) throw badRequest('Falta la forma de pago');
    if (!isDate(paidThrough)) throw badRequest('Falta "pagado hasta" (AAAA-MM-DD)');
    if (!subs.subscriptionOf(org.id)) throw conflict('El consultorio no tiene suscripción: iniciá la prueba primero');
    const out = db.transaction(() => {
        const r = subs.recordPayment(org.id, {
            amount, currency, method: method.trim(), reference: reference || null,
            invoiceNumber: invoiceNumber || null, paidThrough
        }, req.platform.userId);
        subs.audit(ctxOf(req), org.id, 'create', r.payment.id, { amount: [null, amount], period_to: [null, paidThrough] });
        return r;
    })();
    res.status(201).json({
        success: true,
        data: { payment: subs.serializePayment(out.payment), subscription: subs.serializeSubscription(out.subscription) }
    });
});

// A wrong payment is voided, never deleted
router.post('/platform-api/payments/:id/void', (req, res) => {
    const row = db.prepare('SELECT * FROM subscription_payments WHERE id = ?').get(req.params.id);
    if (!row) throw notFound('Pago');
    if (row.voided_at) throw conflict('Ese pago ya está anulado');
    // Anular deja rastro: el motivo es obligatorio (la pantalla también lo pide)
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason) throw badRequest('Falta el motivo de la anulación');
    const voided = db.transaction(() => {
        const v = subs.voidPayment(row.id, req.platform.userId);
        subs.audit(ctxOf(req), row.org_id, 'delete', row.id, { voided: [null, true], reason });
        return v;
    })();
    res.json({ success: true, data: { payment: subs.serializePayment(voided) } });
});

// Suspends by hand (wins over the dates) or lifts it
router.put('/platform-api/orgs/:orgId/suspension', (req, res) => {
    const org = orgOr404(req.params.orgId);
    const { suspended } = req.body || {};
    if (typeof suspended !== 'boolean') throw badRequest('Falta "suspended" (true o false)');
    if (!subs.subscriptionOf(org.id)) throw conflict('El consultorio no tiene suscripción');
    const sub = db.transaction(() => {
        const s = subs.setSuspension(org.id, suspended, req.platform.userId);
        subs.audit(ctxOf(req), org.id, 'update', org.id, { status: [null, s.status] });
        return s;
    })();
    res.json({ success: true, data: { subscription: subs.serializeSubscription(sub) } });
});

// Plans: created or changed, never deleted (active: false deactivates)
router.get('/platform-api/plans', (req, res) => {
    res.json({ success: true, data: { plans: plans.listPlans().map(serializePlan) } });
});

router.post('/platform-api/plans', (req, res) => {
    const { name, patientSeats, price, currency, periodMonths } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) throw badRequest('Falta el nombre del plan');
    if (!Number.isInteger(patientSeats) || patientSeats <= 0) throw badRequest('Las licencias del plan tienen que ser un entero mayor que cero');
    if (!Number.isInteger(price) || price < 0) throw badRequest('El precio tiene que ser un entero, cero o más');
    const plan = plans.createPlan({ name: name.trim(), patientSeats, price, currency, periodMonths });
    res.status(201).json({ success: true, data: { plan: serializePlan(plan) } });
});

router.put('/platform-api/plans/:id', (req, res) => {
    const plan = plans.updatePlan(req.params.id, req.body || {});
    if (!plan) throw notFound('Plan');
    res.json({ success: true, data: { plan: serializePlan(plan) } });
});

const serializePlan = (p) => ({
    id: p.id, name: p.name, patientSeats: p.patient_seats, price: p.price, currency: p.currency,
    periodMonths: p.period_months, active: !!p.active
});

// Valores generales: one key at a time
router.get('/platform-api/settings', (req, res) => {
    res.json({ success: true, data: { settings: settings.getSettings() } });
});

router.put('/platform-api/settings', (req, res) => {
    const { key, value } = req.body || {};
    if (typeof key !== 'string') throw badRequest('Falta la clave del valor');
    let saved;
    try {
        saved = settings.setSetting(key, value, req.platform.userId);
    } catch (err) {
        throw new HttpError(400, err.message, 'VALIDATION_ERROR');
    }
    res.json({ success: true, data: { key, value: saved } });
});

module.exports = router;
