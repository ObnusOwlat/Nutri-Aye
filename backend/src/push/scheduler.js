// Reminder scheduler: a timer that only wakes the queue up. What is due lives in push_deliveries, so a
// restart loses nothing and a second process would find the same rows (claimed one at a time).
const push = require('../repos/portal-push');
const { logger } = require('../lib/logger');

const INTERVAL_MS = 60 * 1000;
let timer = null;
let running = false;

async function tick(now = new Date()) {
    if (running) return; // a slow run is not overlapped by the next timer
    running = true;
    try {
        push.enqueueDue(now);
        await push.deliverDue(now);
    } catch (err) {
        logger.error({ err: err.message }, 'Programador de avisos: error');
    } finally {
        running = false;
    }
}

function start() {
    if (timer) return;
    timer = setInterval(() => { tick().catch(() => {}); }, INTERVAL_MS);
    timer.unref?.();
}

function stop() {
    if (timer) clearInterval(timer);
    timer = null;
}

module.exports = { tick, start, stop };
