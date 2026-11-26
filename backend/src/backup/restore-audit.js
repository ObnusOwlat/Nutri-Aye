// S-07: a restore (or the import of a browser's old data) records, per patient, what it changed: the same before/after
// diff that an edit from the screen leaves. Everything runs in ONE transaction with the import, so the record and the
// change stand or fall together. It wraps importBackup instead of living inside it (serializer.js).
const { createHash } = require('crypto');
const { db } = require('../db/connection');
const { importBackup } = require('./serializer');
const { ownerOf } = require('./tables');
const { snapshot, patientIdOf } = require('../audit/entities');
const { record, diff } = require('../audit/log');

// Backup table → audited entity: the clinical data and the receipts
const AUDITED = {
    patients: 'patient',
    patient_metrics: 'metric',
    patient_conditions: 'condition',
    patient_plans: 'plan',
    week_planner: 'planner',
    patient_evaluations: 'evaluation',
    patient_progress: 'progress',
    patient_portal_access: 'portal',
    billing_invoices: 'invoice',
    billing_quotes: 'quote',
    billing_payments: 'payment'
};

const patientOfClient = db.prepare('SELECT id FROM patients WHERE billing_client_id = ? AND org_id = ? ORDER BY deactivated_at IS NOT NULL, created_at LIMIT 1');
const clientOfInvoice = db.prepare('SELECT client_id FROM billing_invoices WHERE id = ?');

// Receipts, quotes and payments belong to a billing client; the patient is the one linked to it
function patientFor(ctx, entity, values, id) {
    const own = patientIdOf(entity, values, id);
    if (own || !['invoice', 'quote', 'payment'].includes(entity)) return own;
    const clientId = entity === 'payment' ? clientOfInvoice.get(values?.invoice_id)?.client_id : values?.client_id;
    return clientId ? (patientOfClient.get(clientId, ctx.orgId)?.id ?? null) : null;
}

// Rows that only carry details of an audited parent: the parent is what changed for the patient's history.
// [column that names the parent, parent entity]
const CHILDREN = {
    billing_invoice_items: ['invoice_id', 'invoice'],
    billing_quote_items: ['quote_id', 'quote'],
    patient_plan_items: ['patient_plan_id', 'plan'],
    patient_plan_meals: ['patient_plan_id', 'plan'],
    week_planner_items: ['planner_id', 'planner'],
    week_planner_meals: ['planner_id', 'planner'],
    patient_targets: ['patient_id', 'patient']
};
const TABLE_OF = Object.fromEntries(Object.entries(AUDITED).map(([table, entity]) => [entity, table]));

// What is read and compared: the entity's snapshot plus what it leaves out
// - the patient's manual targets (a table with no id of its own)
// - a fingerprint of an evaluation's results (the screen reads them as stored; the JSON itself does not go to the log)
function snap(entity, id, ctx) {
    const values = snapshot(entity, id, ctx);
    if (!values) return values;
    if (entity === 'patient') {
        const metas = db.prepare('SELECT target_key, target FROM patient_targets WHERE patient_id = ? ORDER BY target_key').all(id);
        if (metas.length) values.metas = metas;
    } else if (entity === 'evaluation') {
        const row = db.prepare('SELECT results_json FROM patient_evaluations WHERE id = ?').get(id);
        values.results_huella = row ? createHash('sha256').update(row.results_json ?? '').digest('hex').slice(0, 16) : null;
    }
    return values;
}

// The entities the file touches, each once. A row of another consultorio is never read or recorded (onlyNew skips such
// rows before checking their owner, so the import cannot be trusted to have refused them): only ids that do not exist
// yet (new rows) or that belong to this consultorio.
function targetsOf(ctx, backup) {
    const seen = new Set();
    const targets = [];
    const add = (entity, id) => {
        const key = `${entity}:${id}`;
        if (typeof id !== 'string' || seen.has(key)) return;
        seen.add(key);
        const owner = ownerOf(TABLE_OF[entity], id);
        if (owner === undefined || owner === ctx.orgId) targets.push({ entity, id });
    };
    for (const [table, entity] of Object.entries(AUDITED)) for (const row of backup.tables?.[table] || []) add(entity, row.id);
    for (const [table, [column, entity]] of Object.entries(CHILDREN)) {
        const current = table === 'patient_targets' ? null : db.prepare(`SELECT ${column} AS parent FROM ${table} WHERE id = ?`);
        for (const row of backup.tables?.[table] || []) {
            add(entity, row[column]);
            // A row that moves to another parent also leaves its current one: that history changes too
            if (current && typeof row.id === 'string') add(entity, current.get(row.id)?.parent);
        }
    }
    return targets;
}

const actionFor = (before, after) => {
    if (!before) return 'create';
    if (!before.deactivated_at && after.deactivated_at) return 'deactivate';
    if (before.deactivated_at && !after.deactivated_at) return 'reactivate';
    return 'update';
};

/**
 * importBackup + one audit entry per patient-linked entity that changed, all in the same transaction.
 * origin: what the entries say it came from ('restauración' / 'migración del navegador').
 * Returns the import's counts. The caller still records the summary entry (inside this same call, see `summary`).
 */
const auditedImport = db.transaction((ctx, source, { onlyNew = false, origin, summary } = {}) => {
    const backup = typeof source === 'function' ? source() : source;   // a function: the conversion runs inside the transaction too
    const targets = targetsOf(ctx, backup);
    const before = new Map(targets.map(t => [`${t.entity}:${t.id}`, snap(t.entity, t.id, ctx)]));
    const counts = importBackup(ctx, backup, { onlyNew });
    for (const { entity, id } of targets) {
        const was = before.get(`${entity}:${id}`);
        const now = snap(entity, id, ctx);
        if (!now) continue;
        const changes = diff(was, now);
        if (!Object.keys(changes).length) continue;
        record(ctx, {
            action: actionFor(was, now), entity, entityId: id,
            patientId: patientFor(ctx, entity, now, id), changes: { ...changes, origen: origin }
        });
    }
    if (summary) summary(counts);
    return counts;
});

module.exports = { auditedImport };
