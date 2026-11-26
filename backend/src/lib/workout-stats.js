// Pure stats over completed set logs. Accept camelCase API or snake_case SQL fields.
// history/session are arrays of sets, or session objects with { sets }.
// records returns one entry per metric: { refId, value, previous, isNew }[].
// The first performance of an exercise is the baseline, not a record (no medal on day one);
// ties are not records. A heaviest of 0 kg (bodyweight) is never a record. Never compare different exercises.
const weightOf = set => set.weightKg ?? set.weight_kg;
const refOf = set => set.refId ?? set.ref_id;
const valid = set => set && Number.isInteger(set.reps) && set.reps > 0 && set.reps <= 200
    && Number.isFinite(weightOf(set)) && weightOf(set) >= 0 && weightOf(set) <= 500
    && set.done !== false && set.doneAt !== null && set.done_at !== null;
const setsOf = input => Array.isArray(input)
    ? input.flatMap(row => Array.isArray(row?.sets) ? row.sets : [row])
    : input?.sets || [];

function volume(sets) {
    return setsOf(sets).filter(valid).reduce((total, set) => total + weightOf(set) * set.reps, 0);
}
function e1rm(weight, reps) {
    if (!Number.isFinite(weight) || weight <= 0 || weight > 500
        || !Number.isInteger(reps) || reps < 1 || reps > 12) return null;
    return weight * (1 + reps / 30);
}
// Best by estimated 1RM within its valid range; tie: weight, then reps. Empty => null.
function bestSet(sets) {
    const ranked = setsOf(sets).filter(valid).filter(set => e1rm(weightOf(set), set.reps) !== null);
    ranked.sort((a, b) => e1rm(weightOf(b), b.reps) - e1rm(weightOf(a), a.reps)
        || weightOf(b) - weightOf(a) || b.reps - a.reps);
    return ranked.length ? { ...ranked[0] } : null;
}
function records(history, session) {
    const past = setsOf(history).filter(valid);
    const current = setsOf(session).filter(valid);
    const result = { heaviest: [], mostRepsAtWeight: [], bestE1rm: [] };
    const max = values => values.length ? Math.max(...values) : null;
    for (const refId of new Set(current.map(refOf).filter(id => id != null))) {
        const before = past.filter(set => refOf(set) === refId);
        const today = current.filter(set => refOf(set) === refId);
        const add = (key, value, previous, extra = {}) => {
            if (value !== null) result[key].push({ refId, ...extra, value, previous,
                isNew: previous !== null && value > previous });
        };
        const heaviest = max(today.map(weightOf));
        if (heaviest > 0) add('heaviest', heaviest, max(before.map(weightOf)));
        for (const weightKg of new Set(today.map(weightOf))) {
            add('mostRepsAtWeight', max(today.filter(s => weightOf(s) === weightKg).map(s => s.reps)),
                max(before.filter(s => weightOf(s) === weightKg).map(s => s.reps)), { weightKg });
        }
        const estimates = rows => rows.map(s => e1rm(weightOf(s), s.reps)).filter(v => v !== null);
        add('bestE1rm', max(estimates(today)), max(estimates(before)));
    }
    return result;
}
module.exports = { volume, bestSet, e1rm, records };
