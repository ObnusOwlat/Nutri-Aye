// Patient portal API (/portal-api): Google login, today's plan and exercise ticks.
// Its own cookie (nutri_pid, only sent to /portal-api) and its own sessions:
// the staff cookie never reaches these routes and this cookie never reaches /api.
const crypto = require('crypto');
const express = require('express');
const portal = require('../repos/portal');
const progress = require('../repos/portal-progress');
const { portalWriteLimit } = require('../lib/portal-write-limit');
const push = require('../repos/portal-push');
const pushSender = require('../push/sender');
const google = require('../lib/google-oidc');
const { readCookie } = require('../middleware/auth');
const { PORTAL_SESSION_DAYS } = require('../config');
const { setCookie, clearCookie } = require('../lib/portal-cookies');
const choice = require('../repos/portal-choice');
const { logger } = require('../lib/logger');
const { HttpError, notFound } = require('../lib/http');
const { validate } = require('../validation');
const schemas = require('../validation/portal');

const router = express.Router();

const { PORTAL_COOKIE, requirePatient } = require('../middleware/portal-patient');
const OAUTH_COOKIE = 'nutri_oauth';   // state + PKCE verifier of one login attempt
const OAUTH_PATH = '/portal-api/auth/google';
const OAUTH_MAX_AGE_SEC = 10 * 60;
const PICK_COOKIE = 'nutri_pick';   // the wait of someone who has to choose a consultorio (routes/portal-choice.js)
const PICK_PATH = '/portal-api/auth';
const PICK_MAX_AGE_SEC = 10 * 60;

// Back to the portal page with a reason the page can show (never the Google error itself)
const loginError = (reason) => `/portal/?error=${encodeURIComponent(reason)}`;

router.get('/portal-api/auth/google', (req, res) => {
    if (!google.isConfigured()) return res.redirect(loginError('sin-configurar'));
    const { url, state, verifier } = google.startLogin();
    const payload = Buffer.from(JSON.stringify({ state, verifier })).toString('base64url');
    setCookie(res, OAUTH_COOKIE, payload, { maxAgeSec: OAUTH_MAX_AGE_SEC, path: OAUTH_PATH });
    res.redirect(url);
});

// Equal strings of any length, without throwing: buffers of different sizes are simply not equal
const sameSecret = (a, b) => {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// Google sends the patient back here. Only a verified email with an active access gets in.
router.get('/portal-api/auth/google/callback', async (req, res) => {
    const pending = (() => {
        try { return JSON.parse(Buffer.from(readCookie(req, OAUTH_COOKIE) || '', 'base64url').toString()); } catch { return null; }
    })();
    clearCookie(res, OAUTH_COOKIE, OAUTH_PATH);

    const stateOk = pending && typeof req.query.state === 'string' && typeof pending.state === 'string'
        && /^[A-Za-z0-9_-]{1,128}$/.test(req.query.state) && sameSecret(req.query.state, pending.state);
    if (!stateOk || typeof req.query.code !== 'string') return res.redirect(loginError('sesion'));

    let profile;
    try {
        profile = await google.exchangeCode({ code: req.query.code, codeVerifier: pending.verifier });
    } catch (err) {
        logger.warn({ reason: err.message }, 'Login del portal con Google rechazado');
        return res.redirect(loginError('google'));
    }
    if (!profile.emailVerified || !profile.email) return res.redirect(loginError('email-no-verificado'));

    const matches = portal.findByGoogleEmail(profile.email);
    if (matches.length === 0) return res.redirect(loginError('no-habilitado'));

    // The same email in several consultorios (H-06): only the accesses this Google account can claim count
    const proof = { sub: profile.sub, vouches: google.vouchesForEmail(profile) };
    const mine = choice.claimable('google', matches, proof);
    if (mine.length === 0) {
        return res.redirect(loginError(matches.some(a => a.google_sub && a.google_sub !== profile.sub) ? 'otra-cuenta' : 'correo-no-verificable'));
    }
    if (mine.length > 1) {
        // Nothing is linked or touched until the person chooses
        setCookie(res, PICK_COOKIE, choice.wait('google', { ...proof, email: profile.email }, mine), { maxAgeSec: PICK_MAX_AGE_SEC, path: PICK_PATH });
        return res.redirect('/portal/?elegir=1');
    }

    const access = mine[0];
    portal.bindGoogleAccount(access.id, profile.sub); // first login links the Google account
    portal.touchLogin(access.id);

    const token = portal.createSession(access.id);
    setCookie(res, PORTAL_COOKIE, token, { maxAgeSec: PORTAL_SESSION_DAYS * 86400 });
    res.redirect('/portal/');
});

router.post('/portal-api/logout', (req, res) => {
    const token = readCookie(req, PORTAL_COOKIE);
    if (token) portal.revokeSession(token);
    clearCookie(res, PORTAL_COOKIE);
    res.json({ success: true });
});

// Who is signed in, for the page's header (no plan data)
router.get('/portal-api/session', (req, res) => {
    const session = portal.resolveSession(readCookie(req, PORTAL_COOKIE));
    if (!session) return res.status(401).json({ success: false, error: 'Iniciá sesión con tu cuenta de Google', code: 'PORTAL_UNAUTHENTICATED' });
    res.json({ success: true, data: { accessId: session.accessId, firstName: session.firstName, orgName: session.orgName, paused: !!session.paused, hasPassword: session.hasPassword } });
});

// The day's meals and exercises. Default: today. Window: 7 days either way.
router.get('/portal-api/today', requirePatient, validate(schemas.portalDay, 'query'), (req, res) => {
    const date = req.query.date || portal.todayIso();
    if (!portal.withinPortalWindow(date)) throw new HttpError(400, 'Esa fecha está fuera de la semana que podés ver', 'VALIDATION_ERROR');
    res.json({ success: true, data: portal.dayFor(req.portal, date) });
});

// Tick (or untick) one exercise of the plan. Only today and the 2 days before.
router.put('/portal-api/checks', requirePatient, portalWriteLimit, validate(schemas.exerciseCheck), (req, res) => {
    const { date, itemId, done } = req.body;
    if (!portal.tickable(date)) throw new HttpError(400, 'Solo podés marcar hoy y los dos días anteriores', 'VALIDATION_ERROR');
    if (!portal.setCheck({ ...req.portal, ip: req.ip }, date, itemId, done, req.body.effort ?? null)) throw notFound('Ejercicio');
    res.json({ success: true, data: { date, itemId, done } });
});

// Mark a meal of the plan: followed, skipped or other (+ note). status null unmarks. Same window as exercises.
router.put('/portal-api/meal-checks', requirePatient, portalWriteLimit, validate(schemas.mealCheck), (req, res) => {
    const { date, mealType, status } = req.body;
    const note = status === 'other' ? req.body.note?.trim() || null : null; // a note only goes with "otra cosa"
    if (!portal.tickable(date)) throw new HttpError(400, 'Solo podés marcar hoy y los dos días anteriores', 'VALIDATION_ERROR');
    if (!portal.setMealCheck({ ...req.portal, ip: req.ip }, date, mealType, status, note)) throw notFound('Comida');
    res.json({ success: true, data: { date, mealType, status, note } });
});

// Agua: un toque suma o resta. Con el mismo tapId no se cuenta dos veces.
router.post('/portal-api/water', requirePatient, portalWriteLimit, validate(schemas.waterTap), (req, res) => {
    const { date, tapId, deltaMl } = req.body;
    if (!portal.tickable(date)) throw new HttpError(400, 'Solo podés anotar hoy y los dos días anteriores', 'VALIDATION_ERROR');
    res.json({ success: true, data: progress.addWater({ ...req.portal, ip: req.ip }, date, tapId, deltaMl) });
});

// Deshacer: quita el último toque todavía aplicado del día (una pila). Con el mismo tapId no quita dos veces.
router.post('/portal-api/water/undo', requirePatient, portalWriteLimit, validate(schemas.waterUndo), (req, res) => {
    const { date, tapId } = req.body;
    if (!portal.tickable(date)) throw new HttpError(400, 'Solo podés anotar hoy y los dos días anteriores', 'VALIDATION_ERROR');
    res.json({ success: true, data: progress.undoWater({ ...req.portal, ip: req.ip }, date, tapId) });
});

// Lo que el paciente ve de su progreso en un rango: pesos, cinturas, agua y la meta. Máximo 92 días.
router.get('/portal-api/progress', requirePatient, validate(schemas.checksRange, 'query'), (req, res) => {
    const { from, to } = req.query;
    if (from > to) throw new HttpError(400, 'La fecha "desde" es posterior a "hasta"', 'VALIDATION_ERROR');
    if (portal.daysBetweenDates(from, to) > 92) throw new HttpError(400, 'El rango máximo es de 92 días', 'VALIDATION_ERROR');
    res.json({ success: true, data: { today: portal.todayIso(), ...progress.progressFor(req.portal.patientId, from, to) } });
});

// The shopping list of this week or the next (the Monday that starts it). The list is the plan's, not the day's.
router.get('/portal-api/shopping', requirePatient, validate(schemas.shoppingQuery, 'query'), (req, res) => {
    const thisWeek = portal.mondayOf(portal.todayIso());
    const nextWeek = portal.addDays(thisWeek, 7);
    const week = req.query.week || thisWeek;
    if (week !== thisWeek && week !== nextWeek) throw new HttpError(400, 'Solo la lista de esta semana o de la próxima', 'VALIDATION_ERROR');
    res.json({ success: true, data: portal.shoppingFor(req.portal, week) });
});

// ---------- reminders (Web Push) ----------

// The public key the browser needs to subscribe. 404 when the server has no keys: the portal offers no reminders.
router.get('/portal-api/push/key', requirePatient, (req, res) => {
    if (!pushSender.isConfigured()) throw new HttpError(404, 'Los avisos no están configurados en este servidor', 'NOT_FOUND');
    res.json({ success: true, data: { publicKey: pushSender.publicKey() } });
});

router.put('/portal-api/push/subscription', requirePatient, portalWriteLimit, validate(schemas.pushSubscription), (req, res) => {
    if (!pushSender.isConfigured()) throw new HttpError(404, 'Los avisos no están configurados en este servidor', 'NOT_FOUND');
    res.json({ success: true, data: push.subscribe({ ...req.portal, ip: req.ip }, req.body) });
});

router.delete('/portal-api/push/subscription', requirePatient, portalWriteLimit, validate(schemas.pushEndpoint), (req, res) => {
    res.json({ success: true, data: { removed: push.unsubscribe(req.portal, req.body.endpoint) } });
});

router.get('/portal-api/reminders', requirePatient, (req, res) => {
    res.json({ success: true, data: push.remindersFor(req.portal.accessId) });
});

router.put('/portal-api/reminders', requirePatient, portalWriteLimit, validate(schemas.reminders), (req, res) => {
    const body = { enabled: req.body.enabled, mealTimes: req.body.mealTimes, quietFrom: req.body.quietFrom ?? '21:00', quietTo: req.body.quietTo ?? '07:00' };
    res.json({ success: true, data: push.saveReminders({ ...req.portal, ip: req.ip }, body) });
});

module.exports = router;
