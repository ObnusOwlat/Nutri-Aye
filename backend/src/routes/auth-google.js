// Staff login with Google (admin, nutricionista, recepción). Same session as the password login. Its own
// callback and cookie: nothing is shared with the patient's portal (routes/portal.js).
const express = require('express');
const rateLimit = require('express-rate-limit');
const auth = require('../repos/auth');
const google = require('../lib/google-oidc');
const { record } = require('../audit/log');
const { setSessionCookie, readCookie, COOKIE: SESSION_COOKIE } = require('../middleware/auth');
const { COOKIE_SECURE } = require('../config');
const { validate, z } = require('../validation');
const { HttpError, notFound } = require('../lib/http');

const router = express.Router();

const COOKIE = 'nutri_staff_oauth';
const OAUTH_PATH = '/api/auth/google';
const MAX_AGE_SEC = 10 * 60;

// Same limit as the password login: slows down guessing and repeated attempts. Only a login that worked is not
// counted: every answer here is a redirect, so the status says nothing and the handler marks res.locals.loggedIn.
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 20, skipSuccessfulRequests: true,
    requestWasSuccessful: (req, res) => res.locals.loggedIn === true,
    standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ success: false, error: 'Demasiados intentos. Esperá unos minutos.', code: 'TOO_MANY_ATTEMPTS' })
});

function setCookie(res, value, maxAgeSec) {
    const attrs = [`${COOKIE}=${value}`, 'HttpOnly', 'SameSite=Lax', `Path=${OAUTH_PATH}`, `Max-Age=${maxAgeSec}`];
    if (COOKIE_SECURE) attrs.push('Secure');
    res.append('Set-Cookie', attrs.join('; '));
}

// Back to the login with a reason the screen can say (never Google's own error)
const loginError = (reason) => `/?error=${encodeURIComponent(reason)}`;

// Express 4 does not catch a rejected async handler: a failure ends at the login, not in the process
const safe = (handler) => (req, res) => Promise.resolve(handler(req, res)).catch(() => {
    if (!res.headersSent) res.redirect(loginError('google'));
});

router.get('/api/auth/google', (req, res) => {
    if (!google.isConfigured()) return res.redirect(loginError('sin-configurar'));
    const { url, state, verifier } = google.startLogin({ redirectPath: google.STAFF_CALLBACK_PATH });
    setCookie(res, Buffer.from(JSON.stringify({ state, verifier })).toString('base64url'), MAX_AGE_SEC);
    res.redirect(url);
});

// The one user with this email (and only one consultorio) gets in; otherwise the reason is said
router.get('/api/auth/google/callback', loginLimiter, safe(async (req, res) => {
    const pending = (() => {
        try { return JSON.parse(Buffer.from(readCookie(req, COOKIE) || '', 'base64url').toString()); } catch { return null; }
    })();
    setCookie(res, '', 0);
    const stateOk = pending && typeof req.query.state === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(req.query.state)
        && typeof pending.state === 'string' && google.sameSecret(req.query.state, pending.state);
    if (!stateOk || typeof req.query.code !== 'string') return res.redirect(loginError('sesion'));

    let profile;
    try {
        profile = await google.exchangeCode({ code: req.query.code, codeVerifier: pending.verifier, redirectPath: google.STAFF_CALLBACK_PATH });
    } catch {
        // The reason of Google is not written anywhere (it may carry the account's data)
        record({ ip: req.ip }, { action: 'login_google_failed', entity: 'session', changes: { reason: 'google' } });
        return res.redirect(loginError('google'));
    }
    const refuse = (reason, user = null, orgId = null) => {
        record({ ip: req.ip, userId: user?.id ?? null, orgId }, {
            action: 'login_google_failed', entity: 'session', entityId: user?.id ?? null, changes: { reason }
        });
        return res.redirect(loginError(reason));
    };
    if (!profile.emailVerified || !profile.email) return refuse('email-no-verificado');
    if (!google.vouchesForEmail(profile)) return refuse('correo-no-verificable');

    const user = auth.findUserByEmail(profile.email);
    const memberships = user ? auth.membershipsOf(user.id) : [];
    if (!user || !memberships.length) return refuse('no-habilitado');
    // Enters the first consultorio, as the password login does: the switch to the others is inside the app
    const orgId = memberships[0].orgId;

    // The first Google login links the account; later ones must come from the same Google account
    if (user.google_sub && user.google_sub !== profile.sub) return refuse('otra-cuenta', user, orgId);
    if (!user.google_sub) {
        // The unique index also covers deactivated accounts: a sub they keep is not free to link
        const holder = auth.holderOfGoogleSub(profile.sub);
        if (holder && holder.id !== user.id) return refuse(holder.deactivated_at ? 'no-habilitado' : 'otra-cuenta', user, orgId);
        if (!auth.linkGoogle(user.id, profile.sub)) return refuse('otra-cuenta', user, orgId);
    }

    // A browser that was logged in as someone else does not keep that session open
    const previous = auth.resolveSession(readCookie(req, SESSION_COOKIE));
    if (previous) auth.revokeSession(previous.sessionId);

    const token = auth.createSession({ userId: user.id, orgId, ip: req.ip, userAgent: req.headers['user-agent'] });
    setSessionCookie(res, token);
    res.locals.loggedIn = true;
    record({ ip: req.ip, userId: user.id, orgId }, { action: 'login_google', entity: 'session', entityId: user.id, changes: { via: 'google' } });
    res.redirect('/');
}));

// The clave of one user (admin): it can be turned off only when the user has Google linked, so nobody is left out
const toggleSchema = z.object({ enabled: z.boolean() }).strict();

function setPasswordLoginFor(ctx, userId, enabled) {
    const target = auth.getUser(userId);
    if (!target || !auth.membershipsOf(userId).some(m => m.orgId === ctx.orgId)) throw notFound('Usuario');
    if (!enabled && !target.google_sub) {
        throw new HttpError(409, 'Vinculá la cuenta de Google antes de apagar la contraseña', 'CONFLICT');
    }
    const previous = target.password_login === 1;
    if (previous !== enabled) {
        auth.setPasswordLogin(userId, enabled);
        record(ctx, { action: 'update', entity: 'user', entityId: userId, changes: { password_login: [previous, enabled] } });
    }
    return { id: userId, passwordLogin: enabled };
}

router.put('/api/users/:userId/password-login', validate(toggleSchema), (req, res) => {
    res.json({ success: true, data: setPasswordLoginFor(req.ctx, req.params.userId, req.body.enabled) });
});

// The user's own switch
router.put('/api/auth/password-login', validate(toggleSchema), (req, res) => {
    res.json({ success: true, data: setPasswordLoginFor(req.ctx, req.auth.userId, req.body.enabled) });
});

module.exports = router;
