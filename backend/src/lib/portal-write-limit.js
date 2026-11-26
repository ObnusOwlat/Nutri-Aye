// Limit for the patient's taps and measurements: 60 writes a minute per portal session (by access).
// In memory: one process, one clinic. A tap that is refused is not counted and can be repeated later.
const { HttpError } = require('./http');

const WINDOW_MS = 60 * 1000;
const LIMIT = 60;
const recentWrites = new Map(); // accessId -> timestamps of the last minute

function portalWriteLimit(req, res, next) {
    const key = req.portal?.accessId;
    if (!key) return next();
    const now = Date.now();
    const recent = (recentWrites.get(key) || []).filter(t => now - t < WINDOW_MS);
    if (recent.length >= LIMIT) {
        recentWrites.set(key, recent);
        return next(new HttpError(429, 'Demasiados toques seguidos: esperá un minuto', 'RATE_LIMITED'));
    }
    recent.push(now);
    recentWrites.set(key, recent);
    next();
}

module.exports = { portalWriteLimit, LIMIT };
