// Patient portal, staff side: enable/disable a patient's Google access and see
// which exercises were ticked. Permission: admin and nutricionista (lib/permissions.js).
const express = require('express');
const patients = require('../../repos/patients');
const portal = require('../../repos/portal');
const portalSeats = require('../../repos/portal-seats');
const progress = require('../../repos/portal-progress');
const workout = require('../../repos/portal-workout');
const push = require('../../repos/portal-push');
const { record } = require('../../audit/log');
const { tracked } = require('../../audit/log');
const { validate } = require('../../validation');
const schemas = require('../../validation/portal');
const { notFound, badRequest } = require('../../lib/http');
const { daysBetween } = require('../../repos/portal-dates');

const router = express.Router();

router.param('patientId', (req, res, next, id) => {
    next(patients.exists(req.ctx, id) ? undefined : notFound('Paciente'));
});

router.get('/api/patients/:patientId/portal', (req, res) => {
    res.json({ success: true, data: portal.summary(req.ctx, req.params.patientId) });
});

// Enables with this Google email (or changes it). Limit: one active patient per email in the consultorio.
router.put('/api/patients/:patientId/portal', validate(schemas.portalEnable), (req, res) => {
    const { patientId } = req.params;
    const current = portal.accessFor(req.ctx, patientId);
    const access = tracked(req.ctx, 'portal', current?.id ?? null, () => portal.enable(req.ctx, patientId, req.body.googleEmail));
    res.json({ success: true, data: portal.serializeAccess(access) });
});

router.delete('/api/patients/:patientId/portal', (req, res) => {
    const { patientId } = req.params;
    const current = portal.accessFor(req.ctx, patientId);
    if (!current || current.deactivated_at) throw notFound('Acceso al portal');
    tracked(req.ctx, 'portal', current.id, () => portal.disable(req.ctx, patientId));
    res.json({ success: true });
});

// Pausa y reactivación a mano (el nutricionista decide). Reactivar pasa por el control de cupo.
router.post('/api/patients/:patientId/portal/pause', (req, res) => {
    const access = tracked(req.ctx, 'portal', portal.accessFor(req.ctx, req.params.patientId)?.id ?? null,
        () => portalSeats.pauseByHand(req.ctx, req.params.patientId));
    res.json({ success: true, data: portal.serializeAccess(access) });
});

router.post('/api/patients/:patientId/portal/reactivate', (req, res) => {
    const access = tracked(req.ctx, 'portal', portal.accessFor(req.ctx, req.params.patientId)?.id ?? null,
        () => portalSeats.reactivateByHand(req.ctx, req.params.patientId));
    res.json({ success: true, data: portal.serializeAccess(access) });
});

// Exercises ticked between from and to (both required, YYYY-MM-DD). Meals are in /meal-checks.
router.get('/api/patients/:patientId/exercise-checks', validate(schemas.checksRange, 'query'), (req, res) => {
    const { from, to } = req.query;
    if (from > to) throw badRequest('La fecha "desde" es posterior a "hasta"');
    res.json({ success: true, data: portal.checksBetween(req.params.patientId, from, to) });
});

// Training sessions and the series really done in a range (clinical: the nutricionista, not the front desk)
router.get('/api/patients/:patientId/workouts', validate(schemas.checksRange, 'query'), (req, res) => {
    const { from, to } = req.query;
    if (from > to) throw badRequest('La fecha "desde" es posterior a "hasta"');
    res.json({ success: true, data: workout.workoutsBetween(req.params.patientId, from, to) });
});

// Meals marked between from and to (both required): followed, skipped or other, with its note.
router.get('/api/patients/:patientId/meal-checks', validate(schemas.checksRange, 'query'), (req, res) => {
    const { from, to } = req.query;
    if (from > to) throw badRequest('La fecha "desde" es posterior a "hasta"');
    if (daysBetween(from, to) > 62) throw badRequest('El rango máximo es de 62 días');
    res.json({ success: true, data: portal.mealChecksBetween(req.params.patientId, from, to) });
});

// Water of each day in the range (both required) and the goal. Read by the nutricionista in Seguimiento.
router.get('/api/patients/:patientId/water', validate(schemas.checksRange, 'query'), (req, res) => {
    const { from, to } = req.query;
    if (from > to) throw badRequest('La fecha "desde" es posterior a "hasta"');
    if (daysBetween(from, to) > 62) throw badRequest('El rango máximo es de 62 días');
    res.json({ success: true, data: progress.waterDays(req.params.patientId, from, to) });
});

// The weigh-in reminder: set by the nutricionista (admin and nutricionista, like the rest of the portal)
router.put('/api/patients/:patientId/portal/weigh-day', validate(schemas.weighDay), (req, res) => {
    const { patientId } = req.params;
    const access = portal.accessFor(req.ctx, patientId);
    if (!access || access.deactivated_at) throw notFound('Acceso al portal');
    push.setWeighDay(access.id, req.body);
    record(req.ctx, {
        action: 'update', entity: 'portal', entityId: access.id, patientId,
        changes: { weigh_day: [null, req.body.weekday], weigh_time: [null, req.body.time] }
    });
    res.json({ success: true, data: { weekday: req.body.weekday, time: req.body.time } });
});

module.exports = router;
