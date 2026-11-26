// Backup of the logged-in consultorio (admin only, see lib/permissions.js)
const express = require('express');
const { exportBackup, checkBackup } = require('../backup/serializer');
const { auditedImport } = require('../backup/restore-audit');
const { badRequest } = require('../lib/http');
const { record } = require('../audit/log');
const daily = require('../backup/daily');

const router = express.Router();

router.get('/api/backup/export', (req, res) => {
    const date = daily.localDate(); // the computer's day, not UTC (after 21:00 in Paraguay it is already tomorrow)
    res.setHeader('Content-Disposition', `attachment; filename=nutri-aye-respaldo-${date}.json`);
    const backup = exportBackup(req.ctx);
    const counts = Object.fromEntries(Object.entries(backup.tables).map(([name, rows]) => [name, [null, rows.length]]));
    record(req.ctx, { action: 'export', entity: 'backup', changes: counts });
    res.json(backup);
});

// The automatic daily copies (whole database, on this computer)
router.get('/api/backup/auto', (req, res) => {
    res.json({ success: true, data: daily.status() });
});

router.post('/api/backup/import', (req, res) => {
    const problems = checkBackup(req.body);
    if (problems.length) throw badRequest(`El respaldo no es válido: ${problems.join('; ')}`, problems);
    try {
        // The summary entry and the one per patient are written inside the restore's own transaction
        const imported = auditedImport(req.ctx, req.body, {
            origin: 'restauración',
            summary: (done) => record(req.ctx, { action: 'import', entity: 'backup', changes: Object.fromEntries(Object.entries(done).map(([name, n]) => [name, [null, n]])) })
        });
        res.json({ success: true, data: { imported } });
    } catch (error) {
        if (String(error.code).startsWith('SQLITE_CONSTRAINT')) {
            throw badRequest('El respaldo tiene datos inconsistentes (referencias o valores obligatorios); no se importó nada');
        }
        throw error;
    }
});

module.exports = router;
