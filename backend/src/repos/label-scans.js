// Queue of label photos. Nothing is deleted: an applied scan keeps its row and
// loses only the photo. Every function takes the orgId of the consultorio.
const { db } = require('../db/connection');
const { newId, nowIso } = require('../lib/http');

// The photo is left out of the lists: it is big and only the detail needs it
const SUMMARY = 'id, org_id, created_by, created_at, status, ingredient_id, error, warnings_json';

const stmts = {
    insert: db.prepare(`
        INSERT INTO label_scans (id, org_id, created_by, created_at, status, photo_b64)
        VALUES (@id, @orgId, @userId, @now, 'pending', @photo)
    `),
    get: db.prepare('SELECT * FROM label_scans WHERE id = ? AND org_id = ?'),
    list: db.prepare(`SELECT ${SUMMARY} FROM label_scans WHERE org_id = @orgId AND status = @status ORDER BY created_at ASC LIMIT 200`),
    setExtracted: db.prepare(`
        UPDATE label_scans SET status = 'extracted', extracted_json = @extracted, warnings_json = @warnings, error = NULL
        WHERE id = @id AND org_id = @orgId
    `),
    setFailed: db.prepare(`UPDATE label_scans SET error = @error WHERE id = @id AND org_id = @orgId AND status = 'pending'`),
    setApplied: db.prepare(`
        UPDATE label_scans SET status = 'applied', ingredient_id = @ingredientId, photo_b64 = NULL
        WHERE id = @id AND org_id = @orgId
    `)
};

const create = ({ orgId, userId, photo }) => {
    const id = newId();
    stmts.insert.run({ id, orgId, userId, now: nowIso(), photo });
    return stmts.get.get(id, orgId);
};

const get = (orgId, id) => stmts.get.get(id, orgId) ?? null;

const listPending = (orgId) => stmts.list.all({ orgId, status: 'pending' });

// Every request that left for the vision model, failed or not: each one may be billed.
// Called right before the request, so requests refused earlier (no key, bad image) never count.

// Calls made today (UTC, like the timestamps): the daily cost cap

const saveExtraction = (orgId, id, extracted, warnings) => {
    stmts.setExtracted.run({ id, orgId, extracted: JSON.stringify(extracted), warnings: JSON.stringify(warnings) });
    return get(orgId, id);
};

const saveFailure = (orgId, id, error) => {
    stmts.setFailed.run({ id, orgId, error });
    return get(orgId, id);
};

const markApplied = (orgId, id, ingredientId) => {
    stmts.setApplied.run({ id, orgId, ingredientId });
    return get(orgId, id);
};

module.exports = { create, get, listPending, saveExtraction, saveFailure, markApplied };
