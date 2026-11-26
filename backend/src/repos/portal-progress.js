// Patient portal, progress: the water of the day (the patient's taps) and what the portal reads back:
// the consultorio's weights, for the curve. Reads list explicit columns only (never SELECT *).
// The weight is the nutricionista's: the portal does not write it.
const { db } = require('../db/connection');
const { newId, nowIso, badRequest } = require('../lib/http');
const auditLog = require('../audit/log');
const { waterTargetOf } = require('./targets');
const { todayIso } = require('./portal-dates');

const MAX_DAY_ML = 10000;

const stmts = {
    // The consultorio's weights, for the curve only: date and weight, nothing else
    officeWeightsBetween: db.prepare(`
        SELECT date, weight FROM patient_metrics
        WHERE patient_id = ? AND date BETWEEN ? AND ? AND source = 'consultorio' AND weight IS NOT NULL AND deactivated_at IS NULL
        ORDER BY date
    `),
    waterOn: db.prepare('SELECT ml FROM water_logs WHERE patient_id = ? AND date = ?'),
    waterBetween: db.prepare('SELECT date, ml FROM water_logs WHERE patient_id = ? AND date BETWEEN ? AND ? ORDER BY date'),
    waterEntry: db.prepare('SELECT date, applied_ml FROM water_entries WHERE id = ?'),
    insertWaterEntry: db.prepare(`
        INSERT INTO water_entries (id, patient_id, date, applied_ml, undoes, created_at)
        VALUES (@id, @patientId, @date, @appliedMl, @undoes, @now)
    `),
    // Deshacer's stack: the newest tap of the day that is still applied and not undone yet
    undoTop: db.prepare(`
        SELECT e.id, e.applied_ml FROM water_entries e
        WHERE e.patient_id = ? AND e.date = ? AND e.undoes IS NULL AND e.applied_ml > 0
          AND NOT EXISTS (SELECT 1 FROM water_entries u WHERE u.undoes = e.id)
        ORDER BY e.rowid DESC LIMIT 1
    `),
    upsertWater: db.prepare(`
        INSERT INTO water_logs (id, patient_id, date, ml, created_at, updated_at) VALUES (@id, @patientId, @date, @ml, @now, @now)
        ON CONFLICT (patient_id, date) DO UPDATE SET ml = excluded.ml, updated_at = excluded.updated_at
    `),
};

// Adds (or removes, with a negative amount) water to the day. A repeated tapId changes nothing:
// the browser sends one id per tap, so a double tap or a retry is counted once. Returns the day's state.
function addWater(session, date, tapId, deltaMl) {
    const entryId = `${session.patientId}:${tapId}`;
    return db.transaction(() => {
        const existing = stmts.waterEntry.get(entryId);
        if (existing) {
            if (existing.date !== date) throw badRequest('Ese toque ya se usó en otro día');
            return { ...waterOn(session.patientId, date), appliedMl: existing.applied_ml };
        }
        const current = waterOn(session.patientId, date).ml;
        const ml = Math.min(MAX_DAY_ML, Math.max(0, current + deltaMl));
        const applied = ml - current;
        stmts.insertWaterEntry.run({ id: entryId, patientId: session.patientId, date, appliedMl: applied, undoes: null, now: nowIso() });
        stmts.upsertWater.run({ id: newId(), patientId: session.patientId, date, ml, now: nowIso() });
        auditLog.recordPatient(session, {
            action: 'water_mark', entity: 'water_log', entityId: `${date}`,
            patientId: session.patientId, changes: { date, appliedMl: applied, totalMl: ml }
        });
        return { ...waterOn(session.patientId, date), appliedMl: applied };
    })();
}

// Deshacer: takes back the newest tap of the day that is still applied, by exactly what it applied
// (not by the amount on the button). With nothing left to undo, it changes nothing. A repeated tapId
// changes nothing either. The stack lives in water_entries, so it survives a reload.
function undoWater(session, date, tapId) {
    const entryId = `${session.patientId}:undo:${tapId}`;
    return db.transaction(() => {
        const existing = stmts.waterEntry.get(entryId);
        if (existing) {
            if (existing.date !== date) throw badRequest('Ese deshacer ya se usó en otro día');
            return { ...waterOn(session.patientId, date), undoneMl: -existing.applied_ml };
        }
        const top = stmts.undoTop.get(session.patientId, date);
        if (!top) return { ...waterOn(session.patientId, date), undoneMl: 0 };
        const current = waterOn(session.patientId, date).ml;
        const ml = Math.max(0, current - top.applied_ml);
        const applied = ml - current;
        stmts.insertWaterEntry.run({ id: entryId, patientId: session.patientId, date, appliedMl: applied, undoes: top.id, now: nowIso() });
        stmts.upsertWater.run({ id: newId(), patientId: session.patientId, date, ml, now: nowIso() });
        auditLog.recordPatient(session, {
            action: 'water_undo', entity: 'water_log', entityId: `${date}`,
            patientId: session.patientId, changes: { date, undoneMl: -applied, totalMl: ml }
        });
        return { ...waterOn(session.patientId, date), undoneMl: -applied };
    })();
}

// The day's total, the goal, and how much the next Deshacer takes back (0 = nothing to undo)
function waterOn(patientId, date) {
    const top = stmts.undoTop.get(patientId, date);
    return { ml: stmts.waterOn.get(patientId, date)?.ml ?? 0, target: waterTargetOf(patientId), undoableMl: top?.applied_ml ?? 0 };
}

// What the portal shows: weights and waists, water per day, and the goal. Nothing else.
function progressFor(patientId, from, to) {
    return {
        officeWeights: stmts.officeWeightsBetween.all(patientId, from, to).map(w => ({ date: w.date, weight: w.weight })),
        water: stmts.waterBetween.all(patientId, from, to).map(w => ({ date: w.date, ml: w.ml })),
        waterTarget: waterTargetOf(patientId),
        undoableMl: waterOn(patientId, todayIso()).undoableMl
    };
}

// The staff's view of the same water: each day and the goal
function waterDays(patientId, from, to) {
    return { target: waterTargetOf(patientId), days: stmts.waterBetween.all(patientId, from, to).map(w => ({ date: w.date, ml: w.ml })) };
}

module.exports = { addWater, undoWater, waterOn, progressFor, waterDays, MAX_DAY_ML };
