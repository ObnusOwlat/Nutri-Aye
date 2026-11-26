// Fechas de contrato: YYYY-MM-DD. UTC evita cambios por horario local.
function addDays(day, days) {
    const date = new Date(`${day}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

function effectiveState({ subscription, now }) {
    const dates = {
        graceUntil: subscription?.grace_until ?? null,
        trialEndsAt: subscription?.trial_ends_at ?? null,
        currentPeriodEnd: subscription?.current_period_end ?? null,
    };
    let state = 'paused';
    if (!subscription) state = 'unlimited';
    else if (subscription.status === 'suspended') state = 'suspended';
    else if (subscription.status === 'trial') {
        if (dates.trialEndsAt && now <= dates.trialEndsAt) state = 'trial';
    } else if (dates.currentPeriodEnd && now <= dates.currentPeriodEnd) {
        state = 'active';
    } else if (dates.graceUntil && now <= dates.graceUntil) {
        state = 'grace';
    }
    return { state, ...dates };
}

function canEnable({ state, seats, used }) {
    if (state === 'unlimited') return { ok: true };
    if (state === 'paused' || state === 'suspended') {
        return { ok: false, error: 'expired', seats, used };
    }
    if (seats !== null && used >= seats) {
        return { ok: false, error: 'seats_full', seats, used };
    }
    return { ok: true };
}

function seatPlan({ accesses, seats, now, noticeDays }) {
    const used = accesses.filter(access => access.pausedAt == null);
    // sort opera sobre arrays nuevos; no modifica accesses ni sus objetos.
    const byOldest = (a, b) => a.enabledAt < b.enabledAt ? -1 : a.enabledAt > b.enabledAt ? 1 : 0;
    if (seats !== null && used.length > seats) {
        return {
            pause: used.sort((a, b) => byOldest(b, a)).slice(0, used.length - seats).map(a => a.id),
            reactivate: [],
            noticeFrom: addDays(now, noticeDays),
        };
    }
    const available = seats === null ? accesses.length : seats - used.length;
    const reactivate = accesses
        .filter(access => access.pausedAt != null && access.pausedReason === 'quota')
        .sort(byOldest).slice(0, available).map(access => access.id);
    return { pause: [], reactivate, noticeFrom: null };
}

function graceUntilFor({ currentPeriodEnd, graceDays }) {
    return addDays(currentPeriodEnd, graceDays);
}

module.exports = { effectiveState, canEnable, seatPlan, graceUntilFor };
