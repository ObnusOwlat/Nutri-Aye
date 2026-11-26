// Patient portal, training (P1): the session of the day and the series the patient really did.
// The plan does not change (only the nutricionista changes it). Finishing a session writes the exercise_check of
// every exercise with all its series done, through portal.setCheck: the file, the compliance and the 2D engine
// see the same data as before. Schema: migration 30 (schema/portal-workout.js).
const { db } = require('../db/connection');
const auditLog = require('../audit/log');
const { newId, nowIso, HttpError, notFound } = require('../lib/http');
const portal = require('./portal');
const workoutStats = require('../lib/workout-stats');
const { newRecords, bestsOf } = require('../lib/workout-summary');

const stmts = {
    active: db.prepare("SELECT * FROM workout_sessions WHERE patient_id = ? AND status = 'active'"),
    byId: db.prepare('SELECT * FROM workout_sessions WHERE id = ?'),
    insert: db.prepare(`
        INSERT INTO workout_sessions (id, org_id, patient_id, date, planner_id, started_at, status, created_at, updated_at)
        VALUES (@id, @orgId, @patientId, @date, @plannerId, @now, 'active', @now, @now)
    `),
    close: db.prepare('UPDATE workout_sessions SET status = @status, finished_at = @now, updated_at = @now WHERE id = @id'),
    sets: db.prepare('SELECT * FROM set_logs WHERE session_id = ? ORDER BY item_id, set_index'),
    byClient: db.prepare('SELECT * FROM set_logs WHERE client_id = ?'),
    bySetKey: db.prepare('SELECT * FROM set_logs WHERE session_id = ? AND item_id = ? AND set_index = ?'),
    upsertSet: db.prepare(`
        INSERT INTO set_logs (id, session_id, patient_id, item_id, ref_id, item_name, set_index, target_reps, target_kg, target_minutes,
            reps, weight_kg, minutes, done_at, effort, client_id, client_at, created_at, updated_at)
        VALUES (@id, @sessionId, @patientId, @itemId, @refId, @itemName, @setIndex, @targetReps, @targetKg, @targetMinutes,
            @reps, @weightKg, @minutes, @doneAt, @effort, @clientId, @clientAt, @now, @now)
        ON CONFLICT (session_id, item_id, set_index) DO UPDATE SET reps = excluded.reps, weight_kg = excluded.weight_kg,
            minutes = excluded.minutes, done_at = excluded.done_at, effort = excluded.effort, updated_at = excluded.updated_at,
            client_at = excluded.client_at
        WHERE excluded.client_at >= set_logs.client_at
    `),
    // The last finished session in which this exercise (ref) had series done, and its series (la vez anterior)
    lastSessionOfRef: db.prepare(`
        SELECT s.id, s.date FROM workout_sessions s JOIN set_logs l ON l.session_id = s.id
        WHERE s.patient_id = ? AND s.status = 'finished' AND l.ref_id = ? AND l.done_at IS NOT NULL AND s.id != ?
        ORDER BY s.date DESC, s.finished_at DESC LIMIT 1
    `),
    doneOfRef: db.prepare(`
        SELECT reps, weight_kg, minutes FROM set_logs WHERE session_id = ? AND ref_id = ? AND done_at IS NOT NULL ORDER BY set_index
    `),
    // The done series of the patient's finished sessions, except the one being closed (history for the records)
    doneHistory: db.prepare(`
        SELECT l.ref_id, l.reps, l.weight_kg, l.done_at FROM set_logs l JOIN workout_sessions s ON s.id = l.session_id
        WHERE s.patient_id = ? AND s.status = 'finished' AND s.id != ? AND l.done_at IS NOT NULL AND l.ref_id IS NOT NULL
    `),
    // Every done series of the patient's finished sessions, oldest first (the all-time records)
    allDone: db.prepare(`
        SELECT s.date, l.ref_id, l.item_name, l.reps, l.weight_kg FROM set_logs l JOIN workout_sessions s ON s.id = l.session_id
        WHERE s.patient_id = ? AND s.status = 'finished' AND l.done_at IS NOT NULL AND l.ref_id IS NOT NULL
        ORDER BY s.date, s.finished_at, l.set_index
    `),
    betweenDates: db.prepare(`
        SELECT s.id AS session_id, s.date, s.status, s.started_at, s.finished_at, l.item_id, l.ref_id, l.item_name, l.set_index,
            l.target_reps, l.target_kg, l.target_minutes, l.reps, l.weight_kg, l.minutes, l.effort, l.done_at
        FROM workout_sessions s LEFT JOIN set_logs l ON l.session_id = s.id
        WHERE s.patient_id = ? AND s.date BETWEEN ? AND ?
        ORDER BY s.date, s.started_at, l.item_id, l.set_index
    `)
};

const activeFor = (patientId) => stmts.active.get(patientId) || null;
const dayPlan = (row) => portal.plannedItems(row.org_id, row.patient_id, row.date);

// Series of one plan item: the planned count (at least the ones logged), the target from the plan, what was logged
function setsOf(item, logs) {
    const mine = logs.filter(l => l.item_id === item.id);
    const count = Math.max(item.sets ?? 1, ...mine.map(l => l.set_index));
    return Array.from({ length: count }, (_, i) => {
        const log = mine.find(l => l.set_index === i + 1) || null;
        return {
            setIndex: i + 1,
            reps: log ? log.reps : item.reps ?? null,
            weightKg: log ? log.weight_kg : item.weightKg ?? null,
            minutes: log ? log.minutes : item.minutes ?? null,
            targetReps: item.reps ?? null,
            targetKg: item.weightKg ?? null,
            done: !!log?.done_at,
            effort: log?.effort ?? null
        };
    });
}

// "La vez anterior": the series of the last finished session with this exercise (null when there is none)
function previousOf(patientId, refId, sessionId) {
    if (!refId) return null;
    const last = stmts.lastSessionOfRef.get(patientId, String(refId), sessionId);
    if (!last) return null;
    const sets = stmts.doneOfRef.all(last.id, String(refId)).map(l => ({ reps: l.reps, weightKg: l.weight_kg, minutes: l.minutes }));
    return { date: last.date, sets };
}

// The session as the patient sees it: the day's plan with the series (planned, logged, the last time)
function present(row) {
    const logs = stmts.sets.all(row.id);
    const exercises = dayPlan(row).map(item => {
        const sets = setsOf(item, logs);
        return {
            ...portal.exerciseFor(item, new Map(), new Set()),
            previous: previousOf(row.patient_id, item.refId, row.id),
            sets,
            doneSets: sets.filter(s => s.done).length
        };
    });
    const total = exercises.reduce((n, e) => n + e.sets.length, 0);
    const done = exercises.reduce((n, e) => n + e.doneSets, 0);
    return {
        id: row.id, date: row.date, status: row.status, startedAt: row.started_at,
        progress: { done, total }, exercises
    };
}

// The session of the day: the active one when it is for this date; a new one otherwise (an older active one is
// abandoned, and its series stay). Only today can start (the route checks it).
function startWorkout(session, date) {
    const existing = activeFor(session.patientId);
    if (existing?.date === date) return present(existing);
    const planner = portal.plannerOn(session.orgId, session.patientId, date);
    const id = newId();
    const now = nowIso();
    db.transaction(() => {
        if (existing) {
            stmts.close.run({ id: existing.id, status: 'abandoned', now });
            auditLog.recordPatient(session, {
                action: 'workout_abandon', entity: 'workout_session', entityId: existing.id,
                patientId: session.patientId, changes: { date: existing.date }
            });
        }
        stmts.insert.run({ id, orgId: session.orgId, patientId: session.patientId, date, plannerId: planner?.id ?? null, now });
        auditLog.recordPatient(session, {
            action: 'workout_start', entity: 'workout_session', entityId: id, patientId: session.patientId, changes: { date }
        });
    })();
    return present(stmts.byId.get(id));
}

// The patient's session in progress, or null
function currentWorkout(session) {
    const row = activeFor(session.patientId);
    return row ? present(row) : null;
}

// One series, done or not, as the patient did it. It goes to the session it names: the active one, or an abandoned
// one of this patient (a write that waited in the phone's queue still lands where it was made). A finished session
// refuses. Idempotent by clientId. A write older than the one stored (writtenAt) changes nothing: the newest value stays.
function setSet(session, input) {
    const row = stmts.byId.get(input.sessionId);
    if (!row || row.patient_id !== session.patientId) throw notFound('Entrenamiento');
    if (row.status === 'finished') throw new HttpError(409, 'Ese entrenamiento ya está terminado', 'CONFLICT');
    if (!portal.tickable(row.date)) throw new HttpError(400, 'Solo podés anotar hoy y los dos días anteriores', 'VALIDATION_ERROR');
    const seen = stmts.byClient.get(input.clientId);
    if (seen) {
        if (seen.session_id !== row.id) throw new HttpError(409, 'Esa serie ya es de otro entrenamiento', 'CONFLICT');
        return seen;
    }
    const item = dayPlan(row).find(i => i.id === input.itemId);
    if (!item) throw notFound('Ejercicio');
    const prev = stmts.sets.all(row.id).find(l => l.item_id === item.id && l.set_index === input.setIndex) || null;
    const now = nowIso();
    const next = {
        reps: input.reps ?? null,
        weightKg: input.weightKg ?? null,
        minutes: input.minutes ?? null,
        doneAt: input.done ? now : null,
        effort: input.done ? (input.effort ?? prev?.effort ?? null) : null
    };
    db.transaction(() => {
        stmts.upsertSet.run({
            id: newId(), sessionId: row.id, patientId: row.patient_id, itemId: item.id, refId: item.refId ? String(item.refId) : null,
            itemName: item.name, setIndex: input.setIndex, targetReps: item.reps ?? null, targetKg: item.weightKg ?? null,
            targetMinutes: item.minutes ?? null, reps: next.reps, weightKg: next.weightKg, minutes: next.minutes,
            doneAt: next.doneAt, effort: next.effort, clientId: input.clientId, clientAt: input.writtenAt, now
        });
        const stored = stmts.bySetKey.get(row.id, item.id, input.setIndex);
        const applied = stored.client_at === input.writtenAt;   // an older write did not get in: nothing to audit
        const changed = applied && (!prev || prev.reps !== next.reps || prev.weight_kg !== next.weightKg || prev.minutes !== next.minutes
            || !!prev.done_at !== !!next.doneAt || prev.effort !== next.effort);
        if (changed) {
            auditLog.recordPatient(session, {
                action: 'workout_set', entity: 'set_log', entityId: `${row.id}|${item.id}|${input.setIndex}`,
                patientId: row.patient_id, changes: { done: !!next.doneAt, reps: next.reps, weightKg: next.weightKg, minutes: next.minutes }
            });
        }
    })();
    // By the natural key: a repeat with another clientId updates this row and keeps the first clientId
    return stmts.bySetKey.get(row.id, item.id, input.setIndex);
}

// Ends the session. Each exercise with all its series done gets its exercise_check (the same write as the tick),
// with the effort of its last series that has one. Returns the summary: duration, series, volume, new records.
function finishWorkout(session) {
    const row = activeFor(session.patientId);
    if (!row) throw new HttpError(409, 'No hay un entrenamiento en curso', 'CONFLICT');
    if (!portal.tickable(row.date)) throw new HttpError(400, 'Solo podés cerrar hoy o los dos días anteriores', 'VALIDATION_ERROR');
    const logs = stmts.sets.all(row.id);
    const plan = dayPlan(row);
    const ticked = [];
    db.transaction(() => {
        for (const item of plan) {
            const mine = logs.filter(l => l.item_id === item.id);
            const needed = item.sets ?? 1;
            const doneCount = mine.filter(l => l.done_at && l.set_index <= needed).length;
            if (doneCount < needed) continue;
            const effort = mine.filter(l => l.effort).at(-1)?.effort ?? null;
            portal.setCheck(session, row.date, item.id, true, effort);
            ticked.push(item.id);
        }
        const now = nowIso();
        stmts.close.run({ id: row.id, status: 'finished', now });
        auditLog.recordPatient(session, {
            action: 'workout_finish', entity: 'workout_session', entityId: row.id, patientId: row.patient_id,
            changes: { date: row.date, ticked: ticked.length }
        });
    })();
    const done = logs.filter(l => l.done_at);
    const names = new Map(plan.filter(i => i.refId).map(i => [String(i.refId), i.name]));
    const records = newRecords(done, stmts.doneHistory.all(row.patient_id, row.id), names);
    const durationSec = Math.max(0, Math.round((Date.parse(nowIso()) - Date.parse(row.started_at)) / 1000));
    return {
        id: row.id, status: 'finished', durationSec, exercisesTicked: ticked,
        exercisesTotal: plan.length, seriesPlanned: plan.reduce((n, i) => n + (i.sets ?? 1), 0),
        sets: { done: done.length, total: logs.length },
        volumeKg: workoutStats.volume(done.map(l => ({ reps: l.reps, weightKg: l.weight_kg, doneAt: l.done_at }))),
        records
    };
}

// "Mis récords": the best of each exercise, all-time, with its day. Only this patient's series (the session's patient).
function recordsOf(patientId) {
    return bestsOf(stmts.allDone.all(patientId));
}

// Staff view: the sessions and their series in a range (the clinical data of the nutricionista)
function workoutsBetween(patientId, from, to) {
    const sessions = new Map();
    for (const r of stmts.betweenDates.all(patientId, from, to)) {
        if (!sessions.has(r.session_id)) {
            sessions.set(r.session_id, { id: r.session_id, date: r.date, status: r.status, startedAt: r.started_at, finishedAt: r.finished_at, sets: [] });
        }
        if (r.item_id) {
            sessions.get(r.session_id).sets.push({
                itemId: r.item_id, refId: r.ref_id, name: r.item_name, setIndex: r.set_index,
                target: { reps: r.target_reps, kg: r.target_kg, minutes: r.target_minutes },
                reps: r.reps, weightKg: r.weight_kg, minutes: r.minutes, effort: r.effort, done: !!r.done_at
            });
        }
    }
    return [...sessions.values()];
}

module.exports = { startWorkout, currentWorkout, setSet, finishWorkout, recordsOf, workoutsBetween };
