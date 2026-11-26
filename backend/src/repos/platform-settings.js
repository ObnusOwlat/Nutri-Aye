// Valores generales de la plataforma (platform_settings): días de gracia, prueba, avisos, moneda.
// Todo se cambia desde la pantalla de plataforma; nada va fijo en el código.
const { db } = require('../db/connection');
const { nowIso } = require('../lib/http');

// Each key with the kind of value it takes. Unknown keys are refused.
const KEYS = {
    grace_days: 'int', trial_days: 'int', trial_seats: 'int', warn_days_before_end: 'int',
    downgrade_notice_days: 'int', default_currency: 'text', payment_methods: 'list'
};

const parse = (kind, raw) => (kind === 'int' ? Number(raw) : kind === 'list' ? JSON.parse(raw) : raw);

function getSettings() {
    const out = {};
    for (const row of db.prepare('SELECT key, value FROM platform_settings').all()) {
        if (KEYS[row.key]) out[row.key] = parse(KEYS[row.key], row.value);
    }
    return out;
}

// Returns the new value, or throws if the key or the value is not valid
function setSetting(key, value, userId) {
    const kind = KEYS[key];
    if (!kind) throw new Error(`Valor desconocido: ${key}`);
    let raw;
    if (kind === 'int') {
        if (!Number.isInteger(value) || value < 0) throw new Error(`${key} tiene que ser un número entero, cero o más`);
        raw = String(value);
    } else if (kind === 'list') {
        if (!Array.isArray(value) || !value.every(v => typeof v === 'string' && v.trim())) throw new Error(`${key} tiene que ser una lista de textos`);
        raw = JSON.stringify(value);
    } else {
        if (typeof value !== 'string' || !value.trim()) throw new Error(`${key} no puede estar vacío`);
        raw = value.trim();
    }
    db.prepare(`
        INSERT INTO platform_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by
    `).run(key, raw, nowIso(), userId);
    return parse(kind, raw);
}

module.exports = { getSettings, setSetting, KEYS };
