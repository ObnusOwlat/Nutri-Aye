// "Tu plan" del consultorio: solo lectura, para admin y nutricionista (ver permissions.js).
// Nunca muestra datos de otros consultorios; las licencias en pausa se nombran solo para el nutricionista.
const express = require('express');
const auth = require('../repos/auth');
const subs = require('../repos/subscriptions');
const plans = require('../repos/platform-plans');
const { seatPlan } = require('../lib/subscription-state');
const { todayIso } = require('../repos/portal-dates');

const router = express.Router();

router.get('/api/subscription', (req, res) => {
    const sub = subs.subscriptionOf(req.ctx.orgId);
    if (!sub) return res.json({ success: true, data: { state: 'unlimited' } });
    const { state, graceUntil, trialEndsAt, currentPeriodEnd } = subs.stateOf(sub);
    const plan = sub.plan_id ? plans.getPlan(sub.plan_id) : null;
    const holders = subs.seatHolders(req.ctx.orgId);
    let pending = null;
    if (sub.pending_seats != null) {
        // Who would be paused on the notice date, if nothing changes before then
        const { pause } = seatPlan({ accesses: holders, seats: sub.pending_seats, now: todayIso(), noticeDays: 0 });
        const names = new Map(holders.map(h => [h.id, h.patientName]));
        pending = {
            seats: sub.pending_seats,
            from: sub.pending_from,
            wouldPause: pause.map(id => ({ accessId: id, patientName: names.get(id) }))
        };
    }
    res.json({
        success: true,
        data: {
            planName: plan?.name ?? null, seats: sub.seats, used: subs.usedSeats(req.ctx.orgId), state,
            currentPeriodEnd, graceUntil, trialEndsAt, pending
        }
    });
});

module.exports = router;
