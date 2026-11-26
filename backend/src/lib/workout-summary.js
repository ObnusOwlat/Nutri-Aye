// Records of the patient's training, for the summary of "Terminar" (🏅) and "Mis récords". Pure: the repo passes the rows.
// current: the done series of this session (set_logs rows). history: the done series of the patient's other
// finished sessions. Only records that are new today come back; the first time with an exercise is a baseline.
const workoutStats = require('./workout-stats');

const KINDS = ['heaviest', 'mostRepsAtWeight', 'bestE1rm'];
// Estimates are shown with one decimal: 26,666666666666664 kg is not a value anyone lifted
const round1 = value => (value == null ? value : Math.round(value * 10) / 10);

const asStats = row => ({ refId: row.ref_id, reps: row.reps, weightKg: row.weight_kg, doneAt: row.done_at });

// names: Map refId → exercise name (from the session's items)
function newRecords(current, history, names = new Map()) {
    const found = workoutStats.records(history.map(asStats), current.map(asStats));
    return KINDS.flatMap(kind => found[kind].filter(r => r.isNew).map(r => ({
        kind,
        refId: r.refId,
        name: names.get(r.refId) ?? '',
        value: round1(r.value),
        previous: round1(r.previous),
        ...(r.weightKg !== undefined ? { weightKg: r.weightKg } : {})
    })));
}

// All-time bests of each exercise, each with the day it was set. rows: done series of the finished sessions,
// oldest first (so a tie keeps the first day). Series with no valid load or reps are left out.
function bestsOf(rows) {
    const byRef = new Map();
    for (const row of rows) {
        const { reps, weight_kg: kg, date } = row;
        if (!Number.isInteger(reps) || reps < 1 || reps > 200 || !Number.isFinite(kg) || kg < 0 || kg > 500) continue;
        const refId = String(row.ref_id);
        if (!byRef.has(refId)) byRef.set(refId, { refId, name: row.item_name || '', heaviest: null, mostReps: null, bestE1rm: null });
        const best = byRef.get(refId);
        if (!best.name && row.item_name) best.name = row.item_name;
        if (kg > 0 && (!best.heaviest || kg > best.heaviest.value)) best.heaviest = { value: kg, reps, date };
        if (!best.mostReps || reps > best.mostReps.value) best.mostReps = { value: reps, weightKg: kg, date };
        const estimate = workoutStats.e1rm(kg, reps);
        if (estimate !== null && (!best.bestE1rm || estimate > best.bestE1rm.value)) {
            best.bestE1rm = { value: round1(estimate), weightKg: kg, reps, date };
        }
    }
    return [...byRef.values()].sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = { newRecords, bestsOf };
