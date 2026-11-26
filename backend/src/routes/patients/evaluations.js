// Evaluación nutricional del paciente: previsualizar (no guarda), guardar, listar y desactivar. Solo el grupo clínico
// escribe (lib/permissions.js); recepción lee. Guardar una evaluación cambia la meta de kcal (targetsFor, repos/targets.js: manual > evaluación > plan > fórmula).
const express = require('express');
const patients = require('../../repos/patients');
const evaluations = require('../../repos/evaluations');
const { evaluateNutrition } = require('../../lib/evaluation');
const { tracked } = require('../../audit/log');
const { validate } = require('../../validation');
const { evaluationInput } = require('../../validation/evaluation');
const { notFound } = require('../../lib/http');

const router = express.Router();

router.param('patientId', (req, res, next, id) => {
    next(patients.exists(req.ctx, id) ? undefined : notFound('Paciente'));
});

router.post('/api/patients/:patientId/evaluations/preview', validate(evaluationInput), (req, res) => {
    res.json({ success: true, data: evaluateNutrition(req.body) });
});

router.get('/api/patients/:patientId/evaluations', (req, res) => {
    res.json({ success: true, data: evaluations.list(req.ctx, req.params.patientId) });
});

router.get('/api/patients/:patientId/evaluations/:id', (req, res) => {
    const found = evaluations.get(req.ctx, req.params.patientId, req.params.id);
    if (!found) throw notFound('Evaluación');
    res.json({ success: true, data: found });
});

router.post('/api/patients/:patientId/evaluations', validate(evaluationInput), (req, res) => {
    const saved = tracked(req.ctx, 'evaluation', null, () => evaluations.save(req.ctx, req.params.patientId, req.body));
    res.status(201).json({ success: true, data: saved });
});

// "Borrar" desactiva: la evaluación y su historial quedan en la base
router.delete('/api/patients/:patientId/evaluations/:id', (req, res) => {
    const { patientId, id } = req.params;
    if (!tracked(req.ctx, 'evaluation', id, () => evaluations.deactivate(req.ctx, patientId, id))) throw notFound('Evaluación');
    res.json({ success: true });
});

module.exports = router;
