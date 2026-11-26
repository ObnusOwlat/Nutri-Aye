// The patient's cycle (3c): how many weeks her plan has and the day it starts. Changing it is the screen's job (it asks first)
const express = require('express');
const patients = require('../../repos/patients');
const patientCycle = require('../../repos/patient-cycle');
const { record } = require('../../audit/log');
const { validate } = require('../../validation');
const { patientCycle: cycleSchema } = require('../../validation/planner');
const { notFound } = require('../../lib/http');

const router = express.Router();

router.param('patientId', (req, res, next, id) => {
    next(patients.exists(req.ctx, id) ? undefined : notFound('Paciente'));
});

router.get('/api/patients/:patientId/cycle', (req, res) => {
    res.json({ success: true, data: patientCycle.get(req.params.patientId) });
});

router.put('/api/patients/:patientId/cycle', validate(cycleSchema), (req, res) => {
    const { patientId } = req.params;
    const before = patientCycle.get(patientId);
    const data = patientCycle.set(patientId, req.body);
    record(req.ctx, { action: 'update', entity: 'patient_cycle', entityId: patientId, patientId, changes: { before, after: data } });
    res.json({ success: true, data });
});

module.exports = router;
