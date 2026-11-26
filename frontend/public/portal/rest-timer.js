// Pure transitions. Times are epoch milliseconds; durations and remaining are seconds.
// Persist the returned state per workout; storage, vibration and rendering belong to the caller.
(function (root) {
    'use strict';
    const idle = () => ({ endsAt: null, pausedRemaining: null, durationSec: 0 });
    function number(value, name, nonnegative = false) {
        if (!Number.isFinite(value) || (nonnegative && value < 0)) {
            throw new RangeError(`${name} debe ser un número finito${nonnegative ? ' no negativo' : ''}`);
        }
        return value;
    }
    function remaining(state, now) {
        number(now, 'now');
        return state.pausedRemaining !== null ? state.pausedRemaining
            : state.endsAt === null ? 0 : Math.max(0, (state.endsAt - now) / 1000);
    }
    function start(now, sec) {
        number(now, 'now'); number(sec, 'sec', true);
        return { endsAt: now + sec * 1000, pausedRemaining: null, durationSec: sec };
    }
    function pause(state, now) {
        return { ...state, endsAt: null, pausedRemaining: remaining(state, now) };
    }
    function resume(state, now) {
        number(now, 'now');
        return state.pausedRemaining === null ? { ...state }
            : { ...state, endsAt: now + state.pausedRemaining * 1000, pausedRemaining: null };
    }
    function extend(state, now, sec) {
        number(sec, 'sec', true);
        const left = remaining(state, now) + sec;
        return { endsAt: state.pausedRemaining === null ? now + left * 1000 : null,
            pausedRemaining: state.pausedRemaining === null ? null : left,
            durationSec: state.durationSec + sec };
    }
    // The exercise that carries the timer, and the one that opens next (the same rule): the last one the patient ticked a
    // series of while it has series left; else the first with series left AFTER it, else the first before it (a skipped one).
    // After a reload (no last one): the first with series left. All done: the last one touched, or the last.
    // exercises: [{ id, pending }] in screen order. Returns an id, or null with no exercises.
    function ownerOf(exercises, lastId) {
        const at = exercises.findIndex(e => e.id === lastId);
        if (at >= 0 && exercises[at].pending) return exercises[at].id;
        const next = exercises.slice(at + 1).find(e => e.pending) || exercises.find(e => e.pending);
        return (next || exercises[at] || exercises[exercises.length - 1])?.id ?? null;
    }
    // A rest only makes sense while some series is left in the whole routine
    const restAfterSet = (exercises) => exercises.some(e => e.pending);
    const api = { ownerOf, restAfterSet, initialState: idle, start, pause, resume, extend, skip: idle, remaining };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.RestTimer = api;
})(globalThis);
