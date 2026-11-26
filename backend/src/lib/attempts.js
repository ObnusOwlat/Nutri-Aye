// Contadores de intentos en memoria (un proceso, un consultorio; un reinicio los pone en cero). Con tope: claves
// inventadas no pueden hacerlos crecer sin límite. Las vencidas se borran en cada uso y, si sigue lleno, las más viejas.
const crypto = require('crypto');

const hashKey = (value) => crypto.createHash('sha256').update(String(value).trim().toLowerCase()).digest('hex').slice(0, 32);

function makeStore(cap) {
    const map = new Map();
    const make = (now, isOld) => {
        for (const [key, entry] of map) if (isOld(entry, now)) map.delete(key);
        while (map.size >= cap) map.delete(map.keys().next().value);   // el Map conserva el orden de entrada
    };
    return { map, make };
}

// Cuenta golpes en una ventana fija: hit(key) dice si todavía se permite
function createCounter({ max, windowMs, cap = 5000 }) {
    const { map, make } = makeStore(cap);
    return {
        hit(key) {
            const now = Date.now();
            let entry = map.get(key);
            if (!entry || now - entry.start >= windowMs) {
                if (!entry) make(now, (e, t) => t - e.start >= windowMs);
                else map.delete(key);   // reinsertar al final: es la más reciente
                entry = { start: now, n: 0 };
                map.set(key, entry);
            }
            entry.n++;
            return entry.n <= max;
        },
        // Ya se llegó al máximo en la ventana vigente (para contar solo fallos: full() antes, hit() al fallar)
        full(key) {
            const entry = map.get(key);
            return !!entry && Date.now() - entry.start < windowMs && entry.n >= max;
        },
        clear: (key) => map.delete(key),
        reset: () => map.clear(),
        size: () => map.size
    };
}

// Fallos dentro de una ventana (windowMs, deslizante): pasados `free` (el siguiente ya espera) hay que esperar baseMs,
// el doble, el doble... hasta maxMs desde el último. Los fallos viejos salen de la cuenta solos; un clear() lo limpia todo.
// waitMs(key) = cuánto falta (0 = libre).
function createEscalating({ free, windowMs, baseMs, maxMs, cap = 5000 }) {
    const { map, make } = makeStore(cap);
    const within = (entry, now) => entry.times.filter(t => now - t < windowMs);
    const wait = (n) => (n > free ? Math.min(baseMs * 2 ** (n - free - 1), maxMs) : 0);
    return {
        fail(key) {
            const now = Date.now();
            let entry = map.get(key);
            if (!entry) {
                make(now, (e, t) => t - e.times[e.times.length - 1] >= windowMs);
                entry = { times: [] };
                map.set(key, entry);
            }
            entry.times = within(entry, now);
            entry.times.push(now);
            if (entry.times.length > free + 12) entry.times.shift();   // pasado este punto la espera ya está en su tope
        },
        waitMs(key) {
            const entry = map.get(key);
            if (!entry) return 0;
            const times = within(entry, Date.now());
            if (times.length <= free) return 0;
            return Math.max(0, times[times.length - 1] + wait(times.length) - Date.now());
        },
        clear: (key) => map.delete(key),
        reset: () => map.clear(),
        size: () => map.size
    };
}

module.exports = { createCounter, createEscalating, hashKey };
