// Control de licencias del portal, en un solo lugar: si el consultorio puede dar un acceso más, y por qué
// un paciente ve "Acceso pausado". No depende de repos/portal, así portal.js puede usarlo sin ciclos.
const subscriptions = require('./subscriptions');
const { canEnable } = require('../lib/subscription-state');
const { HttpError, conflict } = require('../lib/http');

// Refuses a new seat when the subscription is over or the seats are used up. Synchronous code with better-sqlite3:
// nothing can enter between this check and the insert that follows it.
function checkSeat(orgId) {
    const sub = subscriptions.subscriptionOf(orgId);
    const { state } = subscriptions.stateOf(sub);
    const used = subscriptions.usedSeats(orgId);
    const seats = sub?.seats ?? Infinity;
    const result = canEnable({ state, seats, used });
    if (result.ok) return;
    if (result.error === 'expired') throw new HttpError(403, 'La suscripción está vencida', 'SUBSCRIPTION_EXPIRED');
    throw conflict(`Usaste ${used} de ${seats} licencias`);
}

// Why the patient's portal is closed, or null. The consultorio's subscription wins; then the access's own pause
// (quota or manual). Pausing never deletes data nor signs anybody out.
function pauseReasonOf(orgId, access) {
    const { state } = subscriptions.stateOf(subscriptions.subscriptionOf(orgId));
    if (state === 'paused' || state === 'suspended') return 'subscription';
    return access.paused_at ? access.paused_reason : null;
}

module.exports = { checkSeat, pauseReasonOf };
