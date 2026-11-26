// S-06: what a restore does with the portal accesses. The email and the state of an access that already exists here
// (revoked, paused) are the destination's: an old backup must not give the entrance back to a wrong mailbox. The accesses that come in count against the license seats: those over the limit are paused
// by quota inside the same transaction (the newest first), without touching the ones that were already here.
const { db } = require('../db/connection');
const { nowIso } = require('../lib/http');
const subscriptions = require('../repos/subscriptions');

const ACCESS_STATE = ['google_email', 'google_sub', 'deactivated_at', 'deactivated_by', 'paused_at', 'paused_reason', 'paused_by'];

const pause = db.prepare(`UPDATE patient_portal_access SET paused_at = ?, paused_reason = 'quota', paused_by = NULL
    WHERE id = ? AND paused_at IS NULL AND deactivated_at IS NULL`);
// The accesses that use a seat (the same rule as subscriptions.usedSeats), newest first
const counting = db.prepare(`
    SELECT a.id FROM patient_portal_access a JOIN patients p ON p.id = a.patient_id AND p.deactivated_at IS NULL
    WHERE a.org_id = ? AND a.deactivated_at IS NULL AND a.paused_at IS NULL
    ORDER BY a.enabled_at DESC, a.rowid DESC`);

// Before the import: which accesses already use a seat
const seatHoldersNow = (orgId) => new Set(counting.all(orgId).map(row => row.id));

// After it: the ones that started to use a seat because of the restore (a new access, or an existing one whose patient
// came back) are paused by quota, newest first, while the consultorio is over its limit. The ones already counting stay.
function holdSeats(ctx, before) {
    const seats = subscriptions.subscriptionOf(ctx.orgId)?.seats;
    if (seats == null) return;   // no subscription or no limit
    const now = nowIso();
    const started = counting.all(ctx.orgId).filter(row => !before.has(row.id));
    let excess = subscriptions.usedSeats(ctx.orgId) - seats;
    for (const { id } of started) {
        if (excess <= 0) break;
        pause.run(now, id);
        excess--;
    }
}

module.exports = { ACCESS_STATE, seatHoldersNow, holdSeats };
