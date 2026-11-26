// Anamnesis (historia clínica) of one patient. Clinical staff only (lib/permissions.js).
const express = require('express');
const patients = require('../../repos/patients');
const anamnesis = require('../../repos/anamnesis');
const { validate } = require('../../validation');
const { anamnesisSave } = require('../../validation/anamnesis');
const { notFound } = require('../../lib/http');

const router = express.Router();

// 404 for every route under a patient that does not exist
router.param('patientId', (req, res, next, id) => {
    next(patients.exists(req.ctx, id) ? undefined : notFound('Paciente'));
});

router.get('/api/patients/:patientId/anamnesis', (req, res) => {
    const record = anamnesis.get(req.ctx, req.params.patientId);
    if (!record) throw notFound('Paciente');
    res.json({ success: true, data: record });
});

router.put('/api/patients/:patientId/anamnesis', validate(anamnesisSave), (req, res) => {
    const record = anamnesis.save(req.ctx, req.params.patientId, req.body);
    if (!record) throw notFound('Paciente');
    res.json({ success: true, data: record });
});

module.exports = router;
