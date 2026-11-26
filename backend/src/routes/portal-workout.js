// Patient portal, training (P1): start the session of today, the session in progress, one series, and finish.
// The series are what the patient did; the plan is never changed from here. See repos/portal-workout.js.
const express = require('express');
const workout = require('../repos/portal-workout');
const portal = require('../repos/portal');
const { portalWriteLimit } = require('../lib/portal-write-limit');
const { requirePatient } = require('../middleware/portal-patient');
const { validate } = require('../validation');
const schemas = require('../validation/portal');
const { HttpError } = require('../lib/http');

const router = express.Router();

// Starts the session of today. An older one still active is abandoned (its series stay).
router.post('/portal-api/workout/start', requirePatient, portalWriteLimit, validate(schemas.workoutStart), (req, res) => {
    if (req.body.date !== portal.todayIso()) throw new HttpError(400, 'Solo podés empezar el entrenamiento de hoy', 'VALIDATION_ERROR');
    res.json({ success: true, data: workout.startWorkout({ ...req.portal, ip: req.ip }, req.body.date) });
});

// The session in progress, with the day's exercises, their series and the last time (null when there is none)
router.get('/portal-api/workout/current', requirePatient, (req, res) => {
    res.json({ success: true, data: workout.currentWorkout(req.portal) });
});

// One series: what she typed and whether it is done. Idempotent by clientId.
router.put('/portal-api/workout/sets', requirePatient, portalWriteLimit, validate(schemas.workoutSet), (req, res) => {
    const row = workout.setSet({ ...req.portal, ip: req.ip }, req.body);
    res.json({ success: true, data: { clientId: row.client_id, itemId: row.item_id, setIndex: row.set_index, reps: row.reps, weightKg: row.weight_kg, minutes: row.minutes, done: !!row.done_at, effort: row.effort } });
});

// Ends the session: each exercise with all its series done gets its exercise_check, as the tick always did
router.post('/portal-api/workout/finish', requirePatient, portalWriteLimit, (req, res) => {
    res.json({ success: true, data: workout.finishWorkout({ ...req.portal, ip: req.ip }) });
});

// "Mis récords": the best of each exercise, all-time. Only the patient's own series (the session's patient, never a parameter).
router.get('/portal-api/workout/records', requirePatient, (req, res) => {
    res.json({ success: true, data: workout.recordsOf(req.portal.patientId) });
});

module.exports = router;
