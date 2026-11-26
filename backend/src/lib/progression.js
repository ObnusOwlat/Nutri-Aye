// Pure progression suggestions. No plan is changed: the professional decides what to apply.
// plan: { activityPlan: { monday: [item], ... }, createdAt } (or the day map itself).
// checks: { itemId, date, doneAt, effort }; SQL item_id/done_at are also accepted.
// Ranges: settings.minReps/maxReps (8/15); each item may override minReps/maxReps.
// settings.decisions: [{ refId, status: applied|edited|dismissed, decidedAt }].
// weightHistory: [{ date, weight, source, deactivatedAt? }]; portal weights are ignored.
// A raw day map may pass its creation date in settings.planCreatedAt. Without it no weight warning is inferred.
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_MS = 86400000;
const positive = value => Number.isFinite(value) && value > 0;

function dateMs(date) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
    const ms = Date.parse(`${date}T00:00:00Z`);
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date ? ms : NaN;
}

function rangeOf(item, settings) {
    const min = item.minReps ?? settings.minReps ?? 8;
    const max = item.maxReps ?? settings.maxReps ?? 15;
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min || max > 200) {
        throw new RangeError('El rango de repeticiones debe ser entero, positivo y ordenado (máximo 200)');
    }
    return { min, max };
}

const doseOf = item => ({ sets: item.sets ?? null, reps: item.reps ?? null,
    weightKg: item.weightKg ?? null, minutes: item.minutes ?? null });

function groupsOf(plan, settings) {
    const groups = new Map();
    for (const day of DAYS) for (const item of plan[day] || []) {
        if (!item.refId || !item.id) continue;
        const refId = String(item.refId);
        const dose = doseOf(item), range = rangeOf(item, settings);
        if (!groups.has(refId)) groups.set(refId, { item, dose, range, days: new Map(), mixed: false });
        const group = groups.get(refId);
        // One proposal cannot safely replace different prescriptions on different days.
        if (JSON.stringify([dose, range]) !== JSON.stringify([group.dose, group.range])) group.mixed = true;
        if (!group.days.has(day)) group.days.set(day, new Set());
        group.days.get(day).add(item.id);
    }
    return groups;
}

function statsFor(group, checks, end) {
    let expected = 0, done = 0, easy = 0, hard = 0;
    for (let n = 14; n >= 1; n--) {
        const date = new Date(end - n * DAY_MS);
        const ids = group.days.get(DAYS[date.getUTCDay()]);
        if (!ids) continue;
        expected++;
        const iso = date.toISOString().slice(0, 10);
        const completed = checks.filter(c => c.date === iso && ids.has(c.itemId ?? c.item_id)
            && !!(c.doneAt ?? c.done_at));
        if (!completed.length) continue;
        done++;
        // A day counts once; a hard report prevails over an easy duplicate.
        if (completed.some(c => c.effort === 'hard')) hard++;
        else if (completed.some(c => c.effort === 'easy')) easy++;
    }
    return { expected, done, easy, hard };
}

function recentDecision(refId, decisions, end) {
    return decisions.some(d => String(d.refId ?? d.ref_id) === refId
        && ['applied', 'edited', 'dismissed'].includes(d.status)
        && (() => {
            const when = dateMs((d.decidedAt ?? d.decided_at ?? '').slice(0, 10));
            return when >= end - 14 * DAY_MS && when <= end;
        })());
}

function weightWarning(history, createdAt, today) {
    const start = dateMs((createdAt || '').slice(0, 10));
    if (!Number.isFinite(start) || start > today) return null;
    const rows = history.filter(m => positive(m.weight) && m.source !== 'portal'
        && !m.deactivatedAt && !m.deactivated_at && dateMs(m.date) <= today)
        .slice().sort((a, b) => b.date.localeCompare(a.date));
    const current = rows[0], baseline = rows.find(m => dateMs(m.date) <= start);
    if (!current || !baseline) return null;
    const change = (current.weight - baseline.weight) / baseline.weight;
    if (Math.abs(change) + Number.EPSILON < 0.05) return null;
    return `Revisá la rutina: el peso del consultorio cambió ${change > 0 ? '+' : ''}${Math.round(change * 100)} % desde que se armó.`;
}

function nextDose(from, range, stats) {
    const { expected, done, easy, hard } = stats;
    if (!expected || !done) return null;
    if (hard >= 2 && done / expected < 0.5) {
        if (positive(from.reps) && from.reps > range.min) {
            return { action: 'decrease', to: { ...from, reps: Math.max(range.min, from.reps - 2) } };
        }
        if (positive(from.reps) && from.reps <= range.min && from.sets > 1) {
            return { action: 'decrease', to: { ...from, sets: from.sets - 1 } };
        }
        return null;
    }
    if (done !== expected || hard || easy <= done / 2) return null;
    if (positive(from.minutes)) {
        const minutes = Math.min(600, from.minutes + Math.min(5, from.minutes * 0.2));
        return minutes > from.minutes ? { action: 'increase', to: { ...from, minutes } } : null;
    }
    if (!positive(from.reps)) return null;
    if (from.reps < range.max) {
        return { action: 'increase', to: { ...from, reps: Math.min(range.max, from.reps + 2) } };
    }
    if (positive(from.weightKg)) {
        // Fixed load step approved by Ariel (28/10): 2.5 kg at any load
        const weightKg = Math.min(500, from.weightKg + 2.5);
        return weightKg > from.weightKg ? { action: 'increase', to: { ...from, weightKg, reps: range.min } } : null;
    }
    if (positive(from.sets) && from.sets < 5) {
        return { action: 'increase', to: { ...from, sets: from.sets + 1, reps: range.min } };
    }
    return null;
}

// What the patient really lifted: the series done on her last day with series (lowest reps of those, heaviest kg).
// performed rows: { date, reps, weightKg, minutes }, done series only. Null when there is nothing to read.
function liftedOf(rows = []) {
    const last = rows.map(r => r.date).sort().at(-1);
    const sets = rows.filter(r => r.date === last && positive(r.reps));
    if (!sets.length) return null;
    const weights = sets.map(s => s.weightKg).filter(positive);
    return { reps: Math.min(...sets.map(s => s.reps)), weightKg: weights.length ? Math.max(...weights) : null };
}

// The base for the next step: the plan's dose, with the reps and kg she really used where the plan has them
function baseOf(dose, lifted) {
    if (!lifted) return dose;
    const base = { ...dose };
    if (positive(dose.reps) && positive(lifted.reps)) base.reps = lifted.reps;
    if (positive(dose.weightKg) && positive(lifted.weightKg)) base.weightKg = lifted.weightKg;
    return base;
}

// The plan's dose, with only the fields the engine moved from the base. Applying keeps the rest of the routine.
function targetOf(dose, base, next) {
    const moved = Object.keys(next.to).filter(k => next.to[k] !== base[k]);
    return { ...dose, ...Object.fromEntries(moved.map(k => [k, next.to[k]])) };
}

const DOSE_KEYS = ['sets', 'reps', 'weightKg', 'minutes'];
const sameDose = (a, b) => DOSE_KEYS.every(k => (a[k] ?? null) === (b[k] ?? null));

// performed: { [refId]: [{ date, reps, weightKg, minutes }] }, the done series of the window (from set_logs).
// Without it, or for an exercise with no series, the next step is the plan's as before.
function suggest({ plan, checks = [], performed = {}, today, weightHistory = [], settings = {} } = {}) {
    if (!plan) return [];
    const end = dateMs(today);
    if (!Number.isFinite(end)) throw new RangeError('today debe ser una fecha real AAAA-MM-DD');
    const groups = groupsOf(plan.activityPlan || plan, settings);
    const warning = weightWarning(weightHistory, plan.createdAt ?? settings.planCreatedAt, end);
    const result = [];
    for (const [refId, group] of groups) {
        if (group.mixed || recentDecision(refId, settings.decisions || [], end)) continue;
        const stats = statsFor(group, checks, end);
        const lifted = liftedOf(performed[refId]);
        const base = baseOf(group.dose, lifted);
        const step = nextDose(base, group.range, stats);
        const next = step && { ...step, to: targetOf(group.dose, base, step) };
        // What she lifted may already be the plan's target: then there is nothing to change
        const change = next && !sameDose(next.to, group.dose) ? next : null;
        if (!change && !warning && !(settings.showMaintain && stats.done)) continue;
        const action = change?.action ?? (warning ? 'review' : 'maintain');
        const reason = action === 'decrease'
            ? `${stats.hard} sesiones "me costó" y cumplimiento menor al 50 % (${stats.done}/${stats.expected}).`
            : stats.done === stats.expected && stats.expected
                ? `2 semanas completas (${stats.done}/${stats.expected}), ${stats.easy} de ${stats.done} "fácil".`
                : `Cumplimiento ${stats.done}/${stats.expected}; ${stats.hard} sesiones "me costó".`;
        const liftedNote = lifted && change ? ` Última vez: ${lifted.reps} reps${lifted.weightKg ? ` con ${lifted.weightKg} kg` : ''}.` : '';
        result.push({ refId, itemName: group.item.name, action, from: { ...group.dose },
            to: change?.to ?? { ...group.dose }, reason: reason + liftedNote, stats, warning, lifted });
    }
    return result;
}

module.exports = { suggest };
