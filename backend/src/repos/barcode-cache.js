// Answers from OpenFoodFacts by barcode. The product data is public, so the cache is
// shared by every consultorio. Only real answers are kept (found / not found),
// never an outage. Entries older than TTL_DAYS are asked again.
const { db } = require('../db/connection');
const { nowIso } = require('../lib/http');

const TTL_DAYS = 30;

const stmts = {
    get: db.prepare('SELECT * FROM barcode_cache WHERE barcode = ?'),
    put: db.prepare(`
        INSERT INTO barcode_cache (barcode, fetched_at, status, payload_json) VALUES (@barcode, @now, @status, @payload)
        ON CONFLICT(barcode) DO UPDATE SET fetched_at = excluded.fetched_at, status = excluded.status, payload_json = excluded.payload_json
    `)
};

// { status, product, fetchedAt } or null when missing or too old
function get(barcode) {
    const row = stmts.get.get(barcode);
    if (!row) return null;
    const ageDays = (Date.now() - Date.parse(row.fetched_at)) / 864e5;
    if (ageDays > TTL_DAYS) return null;
    return { status: row.status, product: row.payload_json ? JSON.parse(row.payload_json) : null, fetchedAt: row.fetched_at };
}

function put(barcode, status, product) {
    stmts.put.run({ barcode, now: nowIso(), status, payload: product ? JSON.stringify(product) : null });
}

module.exports = { get, put };
