// Dates of the patient portal (YYYY-MM-DD). "Today" is the day in the consultorio's
// time zone (APP_TZ), not the server's: the server runs in UTC in the cloud.
const { APP_TZ } = require('../config');
const { DAYS } = require('../constants');

const DAY_MS = 24 * 60 * 60 * 1000;

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: APP_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// en-CA formats as YYYY-MM-DD in the given zone
const todayIso = (now = new Date()) => dayFormat.format(now);

function addDays(date, n) {
    const [y, m, d] = date.split('-').map(Number);
    return isoOf(new Date(y, m - 1, d + n));
}

// b - a in days (0 = same day)
function daysBetween(a, b) {
    const [ya, ma, da] = a.split('-').map(Number);
    const [yb, mb, db] = b.split('-').map(Number);
    return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / DAY_MS);
}

// The planner's day keys start on monday; JS getUTCDay() starts on sunday
function dayKeyOf(date) {
    const [y, m, d] = date.split('-').map(Number);
    return DAYS[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7];
}

// Monday of the week that contains `date`
const mondayOf = (date) => addDays(date, -DAYS.indexOf(dayKeyOf(date)));

// Wall-clock parts of an instant in the consultorio's zone
const zoneParts = new Intl.DateTimeFormat('en-US', {
    timeZone: APP_TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
});
const partsOf = (ms) => Object.fromEntries(zoneParts.formatToParts(new Date(ms)).map(p => [p.type, p.value]));

// Offset of the zone from UTC at that instant, in ms (Paraguay: -3 h, no DST)
const offsetAt = (ms) => {
    const p = partsOf(ms);
    const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
    return asUtc - ms;
};

// The instant of "HH:MM" on a day of the consultorio's zone
function zonedToUtc(date, hhmm) {
    const [y, m, d] = date.split('-').map(Number);
    const [h, min] = hhmm.split(':').map(Number);
    const wall = Date.UTC(y, m - 1, d, h, min);
    let instant = wall - offsetAt(wall);
    instant = wall - offsetAt(instant); // a second pass settles the offset near a change
    return new Date(instant);
}

// Minutes since midnight of an instant in the consultorio's zone
const minutesOf = (now = new Date()) => {
    const p = partsOf(now.getTime());
    return Number(p.hour) * 60 + Number(p.minute);
};

// 0 = monday ... 6 = sunday (the planner's order)
const weekdayOf = (date) => DAYS.indexOf(dayKeyOf(date));

module.exports = { todayIso, isoOf, addDays, daysBetween, dayKeyOf, mondayOf, zonedToUtc, minutesOf, weekdayOf, DAY_MS };
