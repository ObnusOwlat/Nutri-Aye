// Patient progression, staff side: the suggestions for a patient's exercises, and the nutricionista's
// decision on each one (apply, edit, dismiss). Permission: admin and nutricionista (lib/permissions.js).
const express = require('express');
const patients = require('../../repos/patients');
const progression = require('../../repos/portal-progression');
const { validate } = require('../../validation');
const { notFound } = require('../../lib/http');

const router = express.Router();

router.param('patientId', (req, res, next, id) => {
    next(patients.exists(req.ctx, id) ? undefined : notFound('Paciente'));
});

router.get('/api/patients/:patientId/progression', (req, res) => {
    res.json({ success: true, data: progression.suggestionsFor(req.ctx, req.params.patientId) });
});

// What was decided before (last 10): applied, edited or dismissed, newest first
router.get('/api/patients/:patientId/progression/history', (req, res) => {
    res.json({ success: true, data: progression.historyFor(req.params.patientId) });
});

router.post('/api/patients/:patientId/progression/:sid/apply', (req, res) => {
    res.json({ success: true, data: progression.decide(req.ctx, req.params.patientId, req.params.sid, 'applied') });
});

router.post('/api/patients/:patientId/progression/:sid/edit', validate(progression.editable), (req, res) => {
    res.json({ success: true, data: progression.decide(req.ctx, req.params.patientId, req.params.sid, 'edited', { values: req.body }) });
});

router.post('/api/patients/:patientId/progression/:sid/dismiss', (req, res) => {
    res.json({ success: true, data: progression.decide(req.ctx, req.params.patientId, req.params.sid, 'dismissed') });
});

module.exports = router;
