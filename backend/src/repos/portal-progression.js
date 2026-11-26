// Patient portal, progression (2D). The engine (lib/progression.js, pure) reads the patient's data and
// proposes changes to the exercises. The app suggests; the nutricionista applies, edits or dismisses each
// one. The plan changes only then, and every decision is audited. Nothing is deleted.
const { db } = require('../db/connection');
const { newId, nowIso, HttpError, notFound, badRequest } = require('../lib/http');
const { suggest } = require('../lib/progression');
const { activityItem } = require('../validation/activity');
const { record } = require('../audit/log');
const planner = require('./planner');
const { todayIso, addDays } = require('./portal-dates');

const NEW_DAYS = 7;                       // "Nuevo" in the portal after a change, for this many days
const DOSE_FIELDS = ['sets', 'reps', 'weightKg', 'minutes'];
const DAY_MS = 24 * 60 * 60 * 1000;

const stmts = {
    checks: db.prepare('SELECT item_id, date, done_at, effort FROM exercise_checks WHERE patient_id = ? AND date BETWEEN ? AND ?'),
    // The done series of the finished sessions in the window: what she really lifted (the engine reads the last day)
    performed: db.prepare(`SELECT s.date, l.ref_id, l.reps, l.weight_kg, l.minutes
        FROM set_logs l JOIN workout_sessions s ON s.id = l.session_id
        WHERE s.patient_id = ? AND s.status = 'finished' AND s.date BETWEEN ? AND ? AND l.done_at IS NOT NULL AND l.ref_id IS NOT NULL`),
    weights: db.prepare('SELECT date, weight, source, deactivated_at FROM patient_metrics WHERE patient_id = ? AND weight IS NOT NULL ORDER BY date DESC LIMIT 60'),
    decisions: db.prepare(`SELECT ref_id, status, decided_at FROM progression_suggestions
        WHERE patient_id = ? AND status IN ('applied', 'edited', 'dismissed')`),
    findPending: db.prepare(`SELECT id FROM progression_suggestions
        WHERE patient_id = ? AND ref_id = ? AND from_json = ? AND to_json = ? AND status = 'pending'`),
    pendingOf: db.prepare(`SELECT id, ref_id, from_json, to_json FROM progression_suggestions
        WHERE patient_id = ? AND status = 'pending'`),
    supersede: db.prepare(`UPDATE progression_suggestions SET status = 'superseded', updated_at = @now WHERE id = @id`),
    insert: db.prepare(`INSERT INTO progression_suggestions
        (id, org_id, patient_id, ref_id, item_name, action, from_json, to_json, reason, status, created_at, updated_at)
        VALUES (@id, @orgId, @patientId, @refId, @itemName, @action, @fromJson, @toJson, @reason, 'pending', @now, @now)`),
    byId: db.prepare('SELECT * FROM progression_suggestions WHERE id = ? AND patient_id = ? AND org_id = ?'),
    decide: db.prepare(`UPDATE progression_suggestions SET status = @status, decided_by = @userId, decided_at = @now, updated_at = @now
        WHERE id = @id`),
    // An edit keeps the numbers that were actually applied, so the history shows them
    setTo: db.prepare('UPDATE progression_suggestions SET to_json = @toJson WHERE id = @id'),
    history: db.prepare(`SELECT id, item_name, status, decided_at, from_json, to_json FROM progression_suggestions
        WHERE patient_id = ? AND status IN ('applied', 'edited', 'dismissed') ORDER BY decided_at DESC LIMIT ?`),
    recent: db.prepare(`SELECT DISTINCT ref_id FROM progression_suggestions
        WHERE patient_id = ? AND status IN ('applied', 'edited') AND decided_at >= ?`)
};

// The exercises the nutricionista changed in the last 7 days (the portal shows "Nuevo" for them)
function newRefsFor(patientId, now = new Date()) {
    const since = new Date(now.getTime() - NEW_DAYS * DAY_MS).toISOString();
    return new Set(stmts.recent.all(patientId, since).map(r => String(r.ref_id)));
}

// The done series of the window, by exercise (refId): { [refId]: [{ date, reps, weightKg, minutes }] }
function performedFor(patientId, today) {
    const byRef = {};
    for (const r of stmts.performed.all(patientId, addDays(today, -14), addDays(today, -1))) {
        const key = String(r.ref_id);
        if (!byRef[key]) byRef[key] = [];
        byRef[key].push({ date: r.date, reps: r.reps, weightKg: r.weight_kg, minutes: r.minutes });
    }
    return byRef;
}

// The engine's proposals for the patient today, from the current data. Nothing is stored here.
function proposalsFor(ctx, patientId, today = todayIso()) {
    const current = planner.plannerOn(ctx, patientId, today) || null; // the week of today's cycle (3c)
    if (!current) return [];
    return suggest({
        plan: { activityPlan: current.activityPlan || {}, createdAt: current.createdAt ?? current.created_at },
        checks: stmts.checks.all(patientId, addDays(today, -14), addDays(today, -1)),
        performed: performedFor(patientId, today),
        today,
        weightHistory: stmts.weights.all(patientId),
        settings: { minReps: 8, maxReps: 15, decisions: stmts.decisions.all(patientId) }
    });
}

const keyOf = (refId, fromJson, toJson) => `${refId}|${fromJson}|${toJson}`;

// Suggestions for the patient today, stored as pending (a proposal is not stored twice). A pending suggestion
// the engine no longer makes, with the same numbers, is 'superseded': it cannot be applied any more, and the
// pending list does not grow with every visit.
function suggestionsFor(ctx, patientId, today = todayIso()) {
    const list = proposalsFor(ctx, patientId, today);
    const now = nowIso();
    const stillProposed = new Set(list.map(s => keyOf(s.refId, JSON.stringify(s.from), JSON.stringify(s.to))));
    for (const row of stmts.pendingOf.all(patientId)) {
        if (!stillProposed.has(keyOf(row.ref_id, row.from_json, row.to_json))) stmts.supersede.run({ id: row.id, now });
    }
    return list.map(s => {
        const fromJson = JSON.stringify(s.from);
        const toJson = JSON.stringify(s.to);
        let row = stmts.findPending.get(patientId, s.refId, fromJson, toJson);
        if (!row) {
            const id = newId();
            stmts.insert.run({
                id, orgId: ctx.orgId, patientId, refId: s.refId, itemName: s.itemName, action: s.action,
                fromJson, toJson, reason: s.reason, now
            });
            row = { id };
        }
        return { id: row.id, refId: s.refId, itemName: s.itemName, action: s.action, from: s.from, to: s.to, reason: s.reason, warning: s.warning ?? null, lifted: s.lifted, status: 'pending' };
    });
}

// The values the nutricionista may set by hand: the dose fields, at least one of them
const editable = activityItem.pick({ sets: true, reps: true, weightKg: true, minutes: true })
    .refine(v => DOSE_FIELDS.some(k => v[k] != null), 'Indicá al menos un valor');

const pickDose = (values) => Object.fromEntries(DOSE_FIELDS.filter(k => values[k] != null).map(k => [k, values[k]]));
const sameDose = (item, from) => DOSE_FIELDS.every(k => (item[k] ?? null) === (from[k] ?? null));

// Applies, edits or dismisses one suggestion. Applying changes every day of the plan where the exercise is.
// Before changing anything the engine is asked again: the same proposal must still stand (409 otherwise), and
// the routine must still be the one it was calculated from (409 otherwise). "review" and "maintain" change nothing.
function decide(ctx, patientId, sid, outcome, { values = null } = {}) {
    return db.transaction(() => {
        const row = stmts.byId.get(sid, patientId, ctx.orgId);
        if (!row) throw notFound('Sugerencia');
        if (row.status !== 'pending') throw new HttpError(409, 'Esta sugerencia ya se resolvió', 'CONFLICT');
        const from = JSON.parse(row.from_json);
        let to = JSON.parse(row.to_json);
        if (outcome !== 'dismissed') {
            if (row.action === 'review' || row.action === 'maintain') {
                throw badRequest('Esta sugerencia no cambia la rutina: solo se puede descartar');
            }
            const change = outcome === 'edited' ? pickDose(values) : pickDose(to);
            if (!Object.keys(change).length) throw badRequest('No hay cambios para aplicar');
            if (DOSE_FIELDS.every(k => change[k] == null || change[k] === from[k])) {
                throw badRequest('El cambio no modifica la rutina');
            }
            const fresh = proposalsFor(ctx, patientId).find(p => p.refId === row.ref_id
                && JSON.stringify(p.from) === row.from_json
                && (outcome === 'edited' || JSON.stringify(p.to) === row.to_json));
            if (!fresh) throw new HttpError(409, 'La sugerencia cambió, revisala de nuevo', 'CONFLICT');
            const current = planner.plannerOn(ctx, patientId, todayIso()); // the week of today's cycle (3c)
            if (!current) throw notFound('Plan de la semana');
            const plan = {};
            let matched = 0;
            for (const [day, items] of Object.entries(current.activityPlan || {})) {
                plan[day] = items.map(item => {
                    if (String(item.refId) !== row.ref_id) return item;
                    matched++;
                    if (!sameDose(item, from)) throw new HttpError(409, 'La rutina cambió desde que se sugirió: calculala de nuevo', 'CONFLICT');
                    return { ...item, ...change };
                });
            }
            if (!matched) throw badRequest('El ejercicio ya no está en el plan');
            planner.update(ctx, current.id, { patientId, activityPlan: plan });
            to = { ...to, ...change };
        }
        stmts.decide.run({ id: sid, status: outcome, userId: ctx.userId, now: nowIso() });
        if (outcome === 'edited') stmts.setTo.run({ id: sid, toJson: JSON.stringify(to) });
        record(ctx, {
            action: outcome, entity: 'progression', entityId: sid, patientId,
            changes: { refId: row.ref_id, itemName: row.item_name, from, to: outcome === 'dismissed' ? null : to, status: outcome }
        });
        return { id: sid, status: outcome };
    })();
}

// What was decided for this patient, newest first: the last 10 (applied, edited or dismissed)
function historyFor(patientId, limit = 10) {
    return stmts.history.all(patientId, limit).map(r => ({
        id: r.id, itemName: r.item_name, status: r.status, decidedAt: r.decided_at,
        from: JSON.parse(r.from_json), to: r.status === 'dismissed' ? null : JSON.parse(r.to_json)
    }));
}

module.exports = { suggestionsFor, decide, newRefsFor, historyFor, editable };
