// The patient's cycle (3c): how many weeks her plan has and the day it starts. The week of a date is worked out from
// the consultorio's dates (never the phone's clock). weekOn is a pure function; get and set read and write the row.
const { db } = require('../db/connection');
const { nowIso } = require('../lib/http');
const { daysBetween, todayIso } = require('./portal-dates');

const stmts = {
    get: db.prepare('SELECT weeks, start_date FROM patient_cycles WHERE patient_id = ?'),
    upsert: db.prepare(`
        INSERT INTO patient_cycles (patient_id, weeks, start_date, updated_at) VALUES (@patientId, @weeks, @startDate, @now)
        ON CONFLICT (patient_id) DO UPDATE SET weeks = excluded.weeks, start_date = excluded.start_date, updated_at = excluded.updated_at
    `)
};

// One week, from the day the cycle starts; no row means one week with no start (the plan of today)
const DEFAULT_CYCLE = { weeks: 1, startDate: null };

function get(patientId) {
    const row = stmts.get.get(patientId);
    return row ? { weeks: row.weeks, startDate: row.start_date } : { ...DEFAULT_CYCLE };
}

// The week (1 to weeks) of a date. Before the start, or with no start, it is week 1. startsOn is the start while it is
// still ahead (the portal shows it). After the last week the cycle goes back to week 1.
function weekOn(cycle, date) {
    const weeks = cycle?.weeks || 1;
    const start = cycle?.startDate || null;
    if (!start) return { week: 1, weeks, startsOn: null };
    const days = daysBetween(start, date);
    if (days < 0) return { week: 1, weeks, startsOn: start };
    return { week: (Math.floor(days / 7) % weeks) + 1, weeks, startsOn: null };
}

// restart: the cycle starts again today (changing the number of weeks asks for it). Otherwise the fields given are kept
function set(patientId, { weeks, startDate, restart } = {}, today = todayIso()) {
    const current = get(patientId);
    const next = {
        weeks: weeks ?? current.weeks,
        startDate: restart ? today : (startDate !== undefined ? startDate : current.startDate)
    };
    stmts.upsert.run({ patientId, weeks: next.weeks, startDate: next.startDate, now: nowIso() });
    return next;
}

module.exports = { get, set, weekOn };
