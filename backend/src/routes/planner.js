// Weekly planner per patient
const express = require('express');
const planner = require('../repos/planner');
const { tracked, record } = require('../audit/log');
const patients = require('../repos/patients');
const { validate } = require('../validation');
const { plannerCreate, plannerUpdate, plannerCopy } = require('../validation/planner');
const { copyWeek } = require('../repos/planner-copy');
const { capMealItems } = require('../validation/meal-items');
const { notFound, badRequest } = require('../lib/http');

const router = express.Router();

function checkPatient(req, { patientId }) {
    if (patientId && !patients.exists(req.ctx, patientId)) throw badRequest('El paciente no existe');
}

router.get('/api/planner', (req, res) => {
    res.json({ success: true, data: planner.list(req.ctx, { patientId: req.query.patientId }) });
});

router.post('/api/planner', validate(plannerCreate), (req, res) => {
    checkPatient(req, req.body);
    res.status(201).json({ success: true, data: tracked(req.ctx, 'planner', null, () => planner.create(req.ctx, req.body)) });
});

router.put('/api/planner/:id', capMealItems, validate(plannerUpdate), (req, res) => {
    checkPatient(req, req.body);
    // Old format (one recipe per meal): recipes that exist only in a browser (until Fase 4) are skipped and reported.
    // New format (items): an id this consultorio cannot use is refused with 400.
    const legacy = !req.body.items;
    const skipped = legacy ? planner.missingRecipes(req.ctx, req.body.meals) : [];
    const meals = legacy ? req.body.meals?.filter(m => !skipped.includes(m.recipeId)) : undefined;
    const updated = tracked(req.ctx, 'planner', req.params.id, () => planner.update(req.ctx, req.params.id, { ...req.body, meals }));
    if (!updated) throw notFound('Planificación');
    res.json({ success: true, data: updated, skippedMeals: skipped.length });
});

// Copies this week into another week of the same patient (3c). Its content is replaced; the old content is kept as a version
router.post('/api/planner/:id/copy', validate(plannerCopy), (req, res) => {
    const from = planner.getById(req.ctx, req.params.id);
    const data = copyWeek(req.ctx, req.params.id, req.body.toWeek);
    record(req.ctx, { action: 'copy_week', entity: 'planner', entityId: data.id, patientId: from?.patientId ?? null,
        changes: { from: from?.weekNumber ?? null, to: req.body.toWeek } });
    res.json({ success: true, data });
});

router.delete('/api/planner/:id', (req, res) => {
    if (!tracked(req.ctx, 'planner', req.params.id, () => planner.deactivate(req.ctx, req.params.id))) throw notFound('Planificación');
    res.json({ success: true });
});

module.exports = router;
