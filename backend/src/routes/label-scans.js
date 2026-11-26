// Label photos: read a package's nutrition table into a draft for the food form.
// The draft is never saved here: the food is created by POST /api/ingredients
// after the nutricionista confirms it, and then the scan is marked applied.
const express = require('express');
const scans = require('../repos/label-scans');
const ingredients = require('../repos/ingredients');
const { validate } = require('../validation');
const { labelScanCreate, labelScanDraft, labelScanApply } = require('../validation/label-scans');
const { extractLabel, isConfigured } = require('../lib/label-ocr');
const { normalizeExtraction } = require('../lib/label-normalize');
const { badRequest, notFound } = require('../lib/http');

const router = express.Router();

// Express 4 does not catch rejected promises: a throw inside an async handler
// would leave the request without an answer. This passes it to the error handler.
const route = (handler) => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);

// What the browser gets: never the photo itself
const publicScan = (row) => row && ({
    id: row.id,
    status: row.status,
    createdAt: row.created_at,
    ingredientId: row.ingredient_id ?? null,
    error: row.error ?? null
});

// One attempt to read the photo. Any failure keeps the scan pending: nothing is lost.
async function readScan(ctx, scan) {
    const pending = (error) => ({ scan: publicScan(scans.saveFailure(ctx.orgId, scan.id, error)), draft: null, warnings: [] });
    if (!isConfigured()) return pending('No se pudo cargar el motor de lectura en el servidor. La foto queda pendiente.');
    try {
        // The stored photo is a data: URL, so its media type travels with it
        const [, mediaType, imageB64] = scan.photo_b64.match(/^data:([^;]+);base64,(.*)$/);
        const extraction = await extractLabel({ imageB64, mediaType });
        const { draft, warnings } = normalizeExtraction(extraction);
        const saved = scans.saveExtraction(ctx.orgId, scan.id, extraction, warnings);
        return { scan: publicScan(saved), draft, warnings };
    } catch (err) {
        return pending(`No se pudo leer la etiqueta (${err.message}). La foto queda pendiente.`);
    }
}

router.post('/api/label-scans', validate(labelScanCreate), route(async (req, res) => {
    const { photo, mediaType } = req.body;
    const scan = scans.create({ orgId: req.ctx.orgId, userId: req.ctx.userId, photo: `data:${mediaType};base64,${photo}` });
    res.status(201).json({ success: true, data: await readScan(req.ctx, scan) });
}));

// Pending photos: quedan de un intento fallido del motor; se reintentan cuando la persona quiera
router.get('/api/label-scans', (req, res) => {
    const pending = scans.listPending(req.ctx.orgId).map(publicScan);
    res.json({ success: true, data: { pending } });
});

router.post('/api/label-scans/:id/retry', route(async (req, res) => {
    const scan = scans.get(req.ctx.orgId, req.params.id);
    if (!scan) throw notFound('Foto');
    if (scan.status !== 'pending') throw badRequest('Esta foto ya fue leída');
    res.json({ success: true, data: await readScan(req.ctx, scan) });
}));

// Same reading with another density (liquids): no new call to the model
router.post('/api/label-scans/:id/draft', validate(labelScanDraft), (req, res) => {
    const scan = scans.get(req.ctx.orgId, req.params.id);
    if (!scan) throw notFound('Foto');
    if (!scan.extracted_json) throw badRequest('Esta foto todavía no fue leída');
    const { draft, warnings } = normalizeExtraction(JSON.parse(scan.extracted_json), { densityGPerMl: req.body.densityGPerMl ?? null });
    res.json({ success: true, data: { draft, warnings } });
});

// Called after the food was saved: links it and drops the photo
router.post('/api/label-scans/:id/apply', validate(labelScanApply), (req, res) => {
    const scan = scans.get(req.ctx.orgId, req.params.id);
    if (!scan) throw notFound('Foto');
    if (!ingredients.isOwn(req.ctx, req.body.ingredientId)) throw notFound('Alimento');
    res.json({ success: true, data: publicScan(scans.markApplied(req.ctx.orgId, scan.id, req.body.ingredientId)) });
});

module.exports = router;
