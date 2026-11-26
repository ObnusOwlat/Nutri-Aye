// One-time import of a browser's old data (before Fase 4). Adds only new records.
const express = require('express');
const { convert } = require('../migration/browser');
const { auditedImport } = require('../backup/restore-audit');
const { record } = require('../audit/log');
const { badRequest, HttpError } = require('../lib/http');

const router = express.Router();

// A browser's old data is a few thousand rows. 20 MB of valid foods (~100.000 rows) kept the server busy for 20 s.
// The cap counts the records that come in plus the rows made from them: the lines of each recipe and the meals of each plan.
const MAX_ROWS = 50000;
const items = (list) => (Array.isArray(list) ? list : []);
function rowsOf(body) {
    let rows = 0;
    for (const list of Object.values(body)) rows += items(list).length;
    for (const recipe of items(body.recipes)) {
        rows += items(recipe?.ingredients).length;
        if (rows > MAX_ROWS) return rows;
    }
    for (const plan of items(body.patientPlans)) {
        for (const meals of Object.values(plan?.weekPlan || {})) rows += Object.keys(meals || {}).length;
        if (rows > MAX_ROWS) return rows;
    }
    return rows;
}

router.post('/api/migration/browser-data', (req, res) => {
    if (!req.body || typeof req.body !== 'object') throw badRequest('Datos del navegador inválidos');
    const rows = rowsOf(req.body);
    if (rows > MAX_ROWS) throw new HttpError(413, `Los datos del navegador generan ${rows} filas; el máximo es ${MAX_ROWS}`, 'PAYLOAD_TOO_LARGE');
    let imported;
    try {
        imported = auditedImport(req.ctx, () => convert(req.ctx, req.body), {
            onlyNew: true, origin: 'migración del navegador',
            summary: (done) => record(req.ctx, { action: 'import', entity: 'browser_data', changes: Object.fromEntries(Object.entries(done).filter(([, n]) => n).map(([name, n]) => [name, [null, n]])) })
        });
    } catch (error) {
        if (String(error.code).startsWith('SQLITE_CONSTRAINT')) throw badRequest('Los datos del navegador tienen referencias inconsistentes; no se importó nada');
        throw error;
    }
    res.json({ success: true, data: { imported } });
});

module.exports = router;
