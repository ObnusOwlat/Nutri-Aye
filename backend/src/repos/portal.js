// Patient portal: who may enter (one Google account per patient), their portal
// sessions and the exercises they tick. Every query is limited to the consultorio.
// What the patient sees is built here, so no notes, conditions or billing leave this file.
const crypto = require('crypto');
const { db } = require('../db/connection');
const auditLog = require('../audit/log');
const { sha256 } = require('../lib/passwords');
const { newId, nowIso, conflict } = require('../lib/http');
const { PORTAL_SESSION_DAYS } = require('../config');
const planner = require('./planner');
const patientCycle = require('./patient-cycle');
const portalMeals = require('./portal-meals');
const portalProgress = require('./portal-progress');
const portalShopping = require('./portal-shopping');
const portalProgression = require('./portal-progression');
const portalPush = require('./portal-push');
const portalPassword = require('./portal-password');
const exerciseCatalog = require('./exercises');
const { todayIso, isoOf, addDays, daysBetween, dayKeyOf, mondayOf, DAY_MS } = require('./portal-dates');
const { checkSeat, pauseReasonOf } = require('./seat-check');

const stmts = {
    accessByPatient: db.prepare('SELECT * FROM patient_portal_access WHERE patient_id = ? AND org_id = ?'),
    emailTakenInOrg: db.prepare(`
        SELECT 1 FROM patient_portal_access
        WHERE org_id = @orgId AND google_email = @email AND patient_id <> @patientId AND deactivated_at IS NULL
    `),
    // Login: active accesses for this Google email whose patient and consultorio are active
    activeByEmail: db.prepare(`
        SELECT a.id, a.org_id, a.patient_id, a.google_sub, p.first_name, o.name AS org_name
        FROM patient_portal_access a
        JOIN patients p ON p.id = a.patient_id AND p.deactivated_at IS NULL AND p.org_id = a.org_id
        JOIN organizations o ON o.id = a.org_id AND o.deactivated_at IS NULL
        WHERE a.google_email = ? AND a.deactivated_at IS NULL
    `),
    insertAccess: db.prepare(`
        INSERT INTO patient_portal_access (id, org_id, patient_id, google_email, enabled_at, enabled_by)
        VALUES (@id, @orgId, @patientId, @email, @now, @userId)
    `),
    enableAgain: db.prepare(`
        UPDATE patient_portal_access SET google_email = @email, google_sub = NULL, enabled_at = @now, enabled_by = @userId,
            deactivated_at = NULL, deactivated_by = NULL
        WHERE id = @id
    `),
    clearPause: db.prepare('UPDATE patient_portal_access SET paused_at = NULL, paused_reason = NULL, paused_by = NULL WHERE id = ?'),
    deactivate: db.prepare(`
        UPDATE patient_portal_access SET deactivated_at = @now, deactivated_by = @userId
        WHERE id = @id AND deactivated_at IS NULL
    `),
    bindGoogle: db.prepare('UPDATE patient_portal_access SET google_sub = ? WHERE id = ? AND google_sub IS NULL'),
    touchLogin: db.prepare('UPDATE patient_portal_access SET last_login_at = ? WHERE id = ?'),
    revokeAccessSessions: db.prepare('UPDATE portal_sessions SET revoked_at = ? WHERE access_id = ? AND revoked_at IS NULL'),
    insertSession: db.prepare(`
        INSERT INTO portal_sessions (id, token_hash, access_id, created_at, last_seen_at, expires_at)
        VALUES (@id, @tokenHash, @accessId, @now, @now, @expiresAt)
    `),
    // A session works only while its access, patient and consultorio stay active
    sessionByToken: db.prepare(`
        SELECT s.id AS session_id, s.created_at AS session_created_at, s.expires_at, a.id AS access_id, a.org_id, a.patient_id, a.paused_at, a.paused_reason, (a.password_hash IS NOT NULL) AS has_password, p.first_name, o.name AS org_name
        FROM portal_sessions s
        JOIN patient_portal_access a ON a.id = s.access_id AND a.deactivated_at IS NULL
        JOIN patients p ON p.id = a.patient_id AND p.deactivated_at IS NULL AND p.org_id = a.org_id
        JOIN organizations o ON o.id = a.org_id AND o.deactivated_at IS NULL
        WHERE s.token_hash = ? AND s.revoked_at IS NULL
    `),
    revokeSession: db.prepare('UPDATE portal_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL'),
    logo: db.prepare(`
        SELECT pc.logo_b64 FROM billing_pdf_config pc JOIN billing_company c ON c.id = pc.company_id
        WHERE c.org_id = ? AND pc.include_logo = 1 AND pc.logo_b64 IS NOT NULL
    `),
    // Unticking keeps the row with done_at NULL: nothing is deleted
    // A tick without an answer keeps the effort the patient gave before
    tick: db.prepare(`
        INSERT INTO exercise_checks (id, patient_id, date, item_id, item_name, done_at, effort, created_at, updated_at)
        VALUES (@id, @patientId, @date, @itemId, @itemName, @now, @effort, @now, @now)
        ON CONFLICT (patient_id, date, item_id)
        DO UPDATE SET done_at = excluded.done_at, item_name = excluded.item_name,
            effort = COALESCE(excluded.effort, exercise_checks.effort), updated_at = excluded.updated_at
    `),
    untick: db.prepare('UPDATE exercise_checks SET done_at = NULL, effort = NULL, updated_at = ? WHERE patient_id = ? AND date = ? AND item_id = ?'),
    checkOne: db.prepare('SELECT done_at, effort, item_name FROM exercise_checks WHERE patient_id = ? AND date = ? AND item_id = ?'),
    checksOn: db.prepare('SELECT item_id, effort FROM exercise_checks WHERE patient_id = ? AND date = ? AND done_at IS NOT NULL'),
    checksBetween: db.prepare(`
        SELECT id, date, item_id, done_at, effort FROM exercise_checks
        WHERE patient_id = ? AND date BETWEEN ? AND ? AND done_at IS NOT NULL ORDER BY date, item_id
    `)
};

// ---------- access (staff side) ----------

// Any access row of the patient in this consultorio (active or deactivated), or null
function accessFor(ctx, patientId) {
    return stmts.accessByPatient.get(patientId, ctx.orgId) || null;
}

// Enables the portal for a patient with this Google email. Changing the email
// (or enabling again) signs out the old sessions.
function enable(ctx, patientId, googleEmail) {
    const email = googleEmail.trim().toLowerCase();
    const current = accessFor(ctx, patientId);
    if (current && !current.deactivated_at && !current.paused_at && current.google_email === email) return current;
    if (stmts.emailTakenInOrg.get({ orgId: ctx.orgId, email, patientId })) {
        throw conflict('Ese email ya tiene acceso al portal de otro paciente de tu consultorio');
    }
    // A seat is taken when the patient had no access, or it was off or paused. Changing the email of an active one takes none.
    if (!current || current.deactivated_at || current.paused_at) checkSeat(ctx.orgId);
    const now = nowIso();
    // Only the pause was off (same email): the patient keeps its sessions and its data
    if (current && !current.deactivated_at && current.google_email === email) {
        stmts.clearPause.run(current.id);
        return accessFor(ctx, patientId);
    }
    if (current) {
        stmts.revokeAccessSessions.run(now, current.id);
        // The password belonged to the old mailbox's owner: it goes, and so do the pending links (old email and new)
        portalPassword.clearCredentials(current.id, [current.google_email, email]);
        portalPush.revokeAccess(current.id, 'access-changed'); // the reminders were for the old email's phones
        stmts.enableAgain.run({ id: current.id, email, now, userId: ctx.userId });
    } else {
        stmts.insertAccess.run({ id: newId(), orgId: ctx.orgId, patientId, email, now, userId: ctx.userId });
    }
    return accessFor(ctx, patientId);
}

// Deactivates (nothing is deleted) and signs out its sessions. false if there was nothing active.
function disable(ctx, patientId) {
    const current = accessFor(ctx, patientId);
    if (!current || current.deactivated_at) return false;
    const now = nowIso();
    stmts.revokeAccessSessions.run(now, current.id);
    portalPassword.clearCredentials(current.id, [current.google_email]);
    portalPush.revokeAccess(current.id, 'access-off');
    return stmts.deactivate.run({ id: current.id, now, userId: ctx.userId }).changes > 0;
}

const serializeAccess = (row) => row && ({
    id: row.id,
    googleEmail: row.google_email,
    enabled: !row.deactivated_at,
    paused: row.paused_at ? row.paused_reason : null,
    enabledAt: row.enabled_at,
    lastLoginAt: row.last_login_at,
    linked: !!row.google_sub, // false until the patient signs in once
    hasPassword: !!row.password_hash, // never the hash itself
    passwordSetAt: row.password_set_at || null
});

// The planner that holds the week of this date for the patient (her cycle, 3c), or null
const plannerOn = (orgId, patientId, date) => planner.plannerOn({ orgId }, patientId, date);

// Exercises the plan asks for on this date
const itemsOf = (current, date) => current?.activityPlan?.[dayKeyOf(date)] || [];

const plannedItems = (orgId, patientId, date) => itemsOf(plannerOn(orgId, patientId, date), date);

// The last 7 full days (today - 7 .. today - 1) plus today's ticks. Denominator: every tick in the window
// (as it was made) plus the planned exercises of the past days with no tick. Today's unticked ones are not counted yet.
function weekSummary(orgId, patientId) {
    const to = todayIso();
    const from = addDays(to, -7);
    const ticks = stmts.checksBetween.all(patientId, from, to);
    const ticked = new Set(ticks.map(c => `${c.date}|${c.item_id}`));
    let total = 0;
    for (let i = 0; i < 7; i++) {
        const date = addDays(from, i);
        for (const item of itemsOf(plannerOn(orgId, patientId, date), date)) if (!ticked.has(`${date}|${item.id}`)) total++;
    }
    total += ticks.length;
    const meals = portalMeals.weekMeals(date => plannerOn(orgId, patientId, date), patientId, to);
    return { from, to, done: ticks.length, total, meals };
}

function summary(ctx, patientId) {
    return { access: serializeAccess(accessFor(ctx, patientId)), lastWeek: weekSummary(ctx.orgId, patientId) };
}

// Ticks by date for the staff's view, inside one consultorio's patient
function checksBetween(patientId, from, to) {
    return stmts.checksBetween.all(patientId, from, to).map(c => ({ id: c.id, date: c.date, itemId: c.item_id, doneAt: c.done_at }));
}

// Meals marked in a range, for the staff's view (followed, skipped or other, with its note)
const mealChecksBetween = (patientId, from, to) => portalMeals.mealChecksBetween(patientId, from, to);

// ---------- login (Google) ----------

// Active accesses for an email across consultorios (login needs exactly one)
function findByGoogleEmail(email) {
    return stmts.activeByEmail.all(email.trim().toLowerCase());
}

const bindGoogleAccount = (accessId, sub) => stmts.bindGoogle.run(sub, accessId);
const touchLogin = (accessId) => stmts.touchLogin.run(nowIso(), accessId);

// Returns the cookie token; only its hash is stored
function createSession(accessId) {
    const token = crypto.randomBytes(32).toString('base64url');
    const now = new Date();
    stmts.insertSession.run({
        id: newId(), tokenHash: sha256(token), accessId, now: now.toISOString(),
        expiresAt: new Date(now.getTime() + PORTAL_SESSION_DAYS * DAY_MS).toISOString()
    });
    return token;
}

// { accessId, orgId, patientId, firstName, orgName } or null
function resolveSession(token) {
    if (!token) return null;
    const row = stmts.sessionByToken.get(sha256(token));
    if (!row || Date.now() > Date.parse(row.expires_at)) return null;
    return {
        sessionId: row.session_id, createdAt: row.session_created_at, hasPassword: !!row.has_password,
        accessId: row.access_id, orgId: row.org_id, patientId: row.patient_id,
        firstName: row.first_name, orgName: row.org_name, paused: pauseReasonOf(row.org_id, row)
    };
}

const revokeSession = (token) => stmts.revokeSession.run(nowIso(), sha256(token));

// ---------- what the patient sees ----------

// What a patient sees of one exercise: the plan's data plus the catalog's description (wger).
// Pictures are not sent: wger would learn the patient's IP. Pending decision (self-hosting or consent).
// onDay: item id -> effort ('easy' | 'ok' | 'hard' | null) for the ticks of the day. isNew: the nutricionista
// changed this exercise in the last 7 days (the portal shows "Nuevo").
function exerciseFor(item, onDay, newRefs) {
    const info = item.kind === 'exercise' ? exerciseCatalog.exerciseById(item.refId) : null;
    return {
        id: item.id, name: item.name, sets: item.sets ?? null, reps: item.reps ?? null,
        weightKg: item.weightKg ?? null, minutes: item.minutes ?? null, done: onDay.has(item.id), effort: onDay.get(item.id) ?? null,
        description: info?.description?.trim() || null,
        isNew: newRefs.has(String(item.refId)),
        // The rest between series is the plan's (example routines set it); the muscles come from the catalog
        restSec: item.restSec ?? null,
        muscles: info?.muscles ?? []
    };
}

// Today (or another day inside the window): meals to eat, exercises to tick.
// `today` is the consultorio's day, so the page never guesses it from the phone's clock.
function dayFor(session, date) {
    const current = plannerOn(session.orgId, session.patientId, date);
    const key = dayKeyOf(date);
    const onDay = new Map(stmts.checksOn.all(session.patientId, date).map(c => [c.item_id, c.effort]));
    const newRefs = portalProgression.newRefsFor(session.patientId); // one query for the whole day
    const logo = stmts.logo.get(session.orgId)?.logo_b64 ?? null;
    return {
        date,
        today: todayIso(),
        patientFirstName: session.firstName,
        orgName: session.orgName,
        logo,
        water: portalProgress.waterOn(session.patientId, date),
        meals: portalMeals.mealsFor(session.orgId, current, session.patientId, date),
        exercises: (current?.activityPlan?.[key] || []).map(item => exerciseFor(item, onDay, newRefs)),
        canTick: tickable(date),
        // The week of this date in the patient's cycle, and the day the cycle starts when it is still ahead
        cycle: patientCycle.weekOn(patientCycle.get(session.patientId), date)
    };
}

// Only ±7 days around today can be opened from the portal
const withinPortalWindow = (date) => Math.abs(daysBetween(todayIso(), date)) <= 7;

// Only today and the two days before can be ticked
const tickable = (date) => {
    const days = daysBetween(date, todayIso());
    return days >= 0 && days <= 2;
};

// Ticks an exercise of that day's plan, or unticks it. Unticking works even if the plan no longer has the item.
// Every change is audited with actor "paciente". false when there is nothing to tick.
function setCheck(session, date, itemId, done, effort = null) {
    const item = plannedItems(session.orgId, session.patientId, date).find(i => i.id === itemId);
    const before = stmts.checkOne.get(session.patientId, date, itemId);
    if (!item && !(before && !done)) return false;
    const wasDone = !!before?.done_at;
    const effortChanged = !!done && !!effort && effort !== before?.effort;
    if (wasDone === !!done && !effortChanged) return true;
    db.transaction(() => {
        if (done) stmts.tick.run({ id: newId(), patientId: session.patientId, date, itemId, itemName: item?.name ?? before?.item_name ?? '', effort, now: nowIso() });
        else stmts.untick.run(nowIso(), session.patientId, date, itemId);
        auditLog.recordPatient(session, {
            action: 'exercise_mark', entity: 'exercise_check', entityId: `${date}|${itemId}`,
            patientId: session.patientId, changes: { done: !!done, effort: done ? (effort ?? before?.effort ?? null) : null }
        });
    })();
    return true;
}

// Marks a meal of that day's plan (see portal-meals). status null unmarks.
function setMealCheck(session, date, mealType, status, note) {
    return portalMeals.setMealCheck(session, plannerOn(session.orgId, session.patientId, date), date, mealType, status, note);
}

// The list of a week (the planner's meals of the patient). week: a Monday, validated by the route.
function shoppingFor(session, week) {
    return portalShopping.shoppingFor(session, plannerOn(session.orgId, session.patientId, week), week);
}

module.exports = {
    shoppingFor, mondayOf, plannedItems, plannerOn, exerciseFor,
    accessFor, enable, disable, summary, serializeAccess, checksBetween, mealChecksBetween,
    findByGoogleEmail, bindGoogleAccount, touchLogin, createSession, resolveSession, revokeSession,
    dayFor, setCheck, setMealCheck, daysBetweenDates: daysBetween, todayIso, withinPortalWindow, tickable, isoOf, addDays, dayKeyOf
};
