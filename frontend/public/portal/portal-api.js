// Patient portal: calls to /portal-api, the outbox for ticks and marks, and the small DOM helpers the other portal scripts share.
// No inline scripts (the CSP does not allow them). Text from the server goes in with textContent only.
(function () {
    'use strict';

    const toastBox = document.getElementById('toast');

    async function api(path, options = {}) {
        let res;
        try {
            res = await fetch(path, {
                credentials: 'same-origin',
                ...options,
                headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
            });
        } catch {
            // The request did not reach the server (or its answer was lost): status 0, the caller may retry
            const offline = new Error('Sin conexión, probá de nuevo');
            offline.status = 0;
            throw offline;
        }
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
            const error = new Error(body.error || 'No se pudo completar la acción');
            error.status = res.status;
            error.code = body.code;
            throw error;
        }
        return body.data;
    }

    // Small DOM builder: attrs are attributes, "text" is textContent, on<Event> is a listener
    function el(tag, attrs, ...children) {
        const node = document.createElement(tag);
        for (const [key, value] of Object.entries(attrs || {})) {
            if (value === false || value == null) continue;
            if (key === 'text') node.textContent = value;
            else if (key === 'class') node.className = value;
            else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
            else if (value === true) node.setAttribute(key, '');
            else node.setAttribute(key, value);
        }
        for (const child of children) if (child) node.append(child);
        return node;
    }

    let toastTimer = null;
    function toast(message) {
        toastBox.textContent = message;
        toastBox.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { toastBox.hidden = true; }, 3500);
    }

    // One place for failed calls: a session that ended goes to the login, anything else is said in a toast
    function reportError(err) {
        if (err.status === 401) return document.dispatchEvent(new Event('portal:sesion-vencida'));
        if (err.code === 'PORTAL_PAUSED') return document.dispatchEvent(new Event('portal:pausado'));
        toast(err.message);
    }

    // Moves the focus to the screen's title (after changing tab or saving), without scrolling the page
    function focusTitle() {
        const title = document.querySelector('#app h1');
        if (!title) return;
        title.setAttribute('tabindex', '-1');
        title.focus({ preventScroll: true });
    }

    // ---------- Outbox: ticks and marks that did not reach the server ----------
    // A write that fails without an answer (no signal, 429, 5xx) waits here, per access, and goes out when the
    // signal comes back. One entry per tick or mark. Writes are applied by their natural key on the server, so a
    // repeated send changes nothing. If two writes for the same tick or mark wait, the last one wins: the older one
    // is "superseded" and its screen does not paint it. Design: the last write made from this phone wins.
    // Cleared on sign-out and when the session ends; entries older than 3 days are dropped; queues of other
    // accesses are purged when a session opens. It holds health data on a phone that may be shared.
    const OUTBOX_PREFIX = 'na:outbox:';
    const OUTBOX_TTL_MS = 3 * 24 * 60 * 60 * 1000;
    const RETRY_MS = 60 * 1000;   // after a 429 or a 5xx, one more try in a minute (not only when the page wakes up)
    const MAX_SERVER_TRIES = 5;   // 5xx answers in a row for one entry: it is discarded, and the patient is told
    const outboxKey = {
        exercise: (date, itemId) => `ex|${date}|${itemId}`,
        meal: (date, mealType) => `meal|${date}|${mealType}`,
        set: (sessionId, itemId, setIndex) => `set|${sessionId}|${itemId}|${setIndex}`
    };

    let accessId = null;
    let queue = new Map(); // key -> entry { path, body, at, tries, outcome, error, superseded }
    let running = null;    // the send in progress, shared by everyone who asks while it runs
    let retryTimer = null;

    const storageKey = () => `${OUTBOX_PREFIX}${accessId}`;

    function saveQueue() {
        if (!accessId) return;
        try {
            if (queue.size) {
                const stored = [...queue].map(([key, e]) => [key, { path: e.path, body: e.body, at: e.at, tries: e.tries }]);
                localStorage.setItem(storageKey(), JSON.stringify(stored));
            } else {
                localStorage.removeItem(storageKey());
            }
        } catch { /* the browser refused storage: the queue lives in memory until the page closes */ }
    }

    // Entries older than the TTL are dropped here, so a stale tick never goes out days later
    function readQueue() {
        try {
            const now = Date.now();
            return new Map(JSON.parse(localStorage.getItem(storageKey()) || '[]')
                .filter(([, e]) => now - e.at < OUTBOX_TTL_MS)
                .map(([key, e]) => [key, { ...e, tries: e.tries || 0, outcome: 'waiting', error: null, superseded: false }]));
        } catch { return new Map(); }
    }

    // Removes the queues of other accesses (a patient before this one on the phone); with keepId null, every queue
    function purgeOutboxes(keepId = null) {
        const keep = keepId ? OUTBOX_PREFIX + keepId : null;
        try {
            for (let i = localStorage.length - 1; i >= 0; i--) {
                const key = localStorage.key(i);
                if (key && key.startsWith(OUTBOX_PREFIX) && key !== keep) localStorage.removeItem(key);
            }
        } catch { /* nothing else to clear */ }
    }

    // Opens the queue of this access (once the session is read): what was not sent before comes back
    function openOutbox(id) {
        purgeOutboxes(id);
        accessId = id;
        queue = readQueue();
        saveQueue();
    }

    // Sign-out or a session that ended: nothing of this patient stays on the phone
    function clearOutbox() {
        if (accessId) {
            try { localStorage.removeItem(storageKey()); } catch { /* nothing else to clear */ }
        }
        clearTimeout(retryTimer);
        retryTimer = null;
        queue = new Map();
        accessId = null;
    }

    function scheduleRetry() {
        if (retryTimer) return;
        retryTimer = setTimeout(() => { retryTimer = null; return syncNow(); }, RETRY_MS);
    }

    // Sends the queue in order until it is empty or the signal is gone. Every answer the server refuses is final for
    // that entry (a tick outside its window, a deleted item, an expired entry) and is returned as an error.
    async function sendQueue() {
        const result = { errors: [], sentAny: false, refusedAny: false };
        const refuse = (key, entry, error) => {
            entry.outcome = 'refused';
            entry.error = error;
            result.errors.push(error);
            result.refusedAny = true;
            if (queue.get(key) === entry) queue.delete(key);
        };
        while (accessId && queue.size) {
            const [key, entry] = queue.entries().next().value;
            if (Date.now() - entry.at >= OUTBOX_TTL_MS) {
                refuse(key, entry, new Error('Una marca de hace más de tres días no se envió'));
                saveQueue();
                continue;
            }
            try {
                await api(entry.path, { method: 'PUT', body: JSON.stringify(entry.body) });
                entry.outcome = 'sent';
                result.sentAny = true;
            } catch (err) {
                if (err.status === 401) {
                    refuse(key, entry, err);
                    clearOutbox();
                    document.dispatchEvent(new Event('portal:sesion-vencida'));
                    break;
                }
                if (err.status === 0) break;                 // no signal: it waits for the next try
                // Paused (licencias): the marks stay in the queue and go out when the access is back
                if (err.code === 'PORTAL_PAUSED') { saveQueue(); break; }
                if (err.status === 429) { scheduleRetry(); break; }
                if (err.status >= 500) {
                    entry.tries += 1;
                    if (entry.tries < MAX_SERVER_TRIES) { saveQueue(); scheduleRetry(); break; }
                    refuse(key, entry, new Error('El servidor no pudo guardar una marca: se descartó'));
                    saveQueue();
                    continue;
                }
                refuse(key, entry, err);
            }
            if (queue.get(key) === entry) queue.delete(key);
            saveQueue();
        }
        return result;
    }

    // One send at a time. A background send (sync) that sent or refused something tells the screens to read the day again.
    function flush(source) {
        if (!running) {
            running = sendQueue().then((result) => {
                if (result.refusedAny || (source === 'sync' && result.sentAny)) {
                    document.dispatchEvent(new Event('portal:outbox-changed'));
                }
                return result;
            }).finally(() => { running = null; });
        }
        return running;
    }

    // Used when the signal comes back, the app is shown again, or the page opens: sends what waits and says what the server refused
    function syncNow() {
        if (!accessId || !queue.size) return Promise.resolve();
        return flush('sync').then((result) => result.errors.forEach((err) => toast(err.message)));
    }

    // A tick or a mark. Sent now, or kept (pending, not reverted) when there is no signal.
    // Resolves { pending, superseded }: a superseded write does not paint the screen (a newer write for the same tick
    // or mark did). Throws what the server refused for this write, so the screen puts the tick back the way it was.
    async function write(key, path, body) {
        const entry = { path, body, at: Date.now(), tries: 0, outcome: 'waiting', error: null, superseded: false };
        const older = queue.get(key);
        if (older) older.superseded = true;
        queue.set(key, entry);
        saveQueue();
        const result = await flush('write');
        result.errors.filter((err) => err !== entry.error).forEach((err) => toast(err.message));
        if (entry.outcome === 'refused') {
            if (!entry.superseded) throw entry.error;
            toast(entry.error.message);
            return { pending: queue.has(key), superseded: true };
        }
        return { pending: entry.outcome === 'waiting', superseded: entry.superseded };
    }

    // What the patient set and still waits to send (the body), or null
    const pendingBody = (key) => queue.get(key)?.body ?? null;

    // How many writes still wait for the signal (the training does not finish while any series waits)
    const pendingCount = () => queue.size;

    window.addEventListener('online', syncNow);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') syncNow();
    });

    window.PortalApi = {
        api, el, toast, reportError, focusTitle,
        outboxKey, write, pendingBody, pendingCount, openOutbox, clearOutbox, purgeOutboxes, syncNow
    };
})();
