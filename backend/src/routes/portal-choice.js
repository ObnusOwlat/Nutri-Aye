// Patient portal: the person who proved their email (Google) and has it in more than one consultorio picks which to enter.
// Nobody is told about the other consultorio: the staff of each one sees nothing of this, neither before nor after (H-06).
const express = require('express');
const rateLimit = require('express-rate-limit');
const portal = require('../repos/portal');
const choice = require('../repos/portal-choice');
const { record } = require('../audit/log');
const { readCookie } = require('../middleware/auth');
const { setCookie, clearCookie } = require('../lib/portal-cookies');
const { PORTAL_COOKIE } = require('../middleware/portal-patient');
const { PORTAL_SESSION_DAYS } = require('../config');
const { HttpError } = require('../lib/http');
const { validate, z, requiredText } = require('../validation');

const router = express.Router();

const PICK_COOKIE = 'nutri_pick';   // same as routes/portal.js; its path is /portal-api/auth

// Like the login: 20 failed tries per 15 minutes per IP
const chooseLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 20, skipSuccessfulRequests: true, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ success: false, error: 'Demasiados intentos. Esperá unos minutos.', code: 'TOO_MANY_ATTEMPTS' })
});

const expired = () => new HttpError(401, 'El inicio de sesión venció. Volvé a intentarlo.', 'PORTAL_UNAUTHENTICATED');

// The accesses the person can still claim right now (they may have been paused, switched off or linked meanwhile)
function liveChoices(entry) {
    const { email, ...proof } = entry.proof;
    return choice.claimable(entry.method, portal.findByGoogleEmail(email), proof).filter(a => entry.accessIds.includes(a.id));
}

router.get('/portal-api/auth/choices', (req, res) => {
    const entry = choice.find(readCookie(req, PICK_COOKIE));
    if (!entry) throw expired();
    // The consultorio's name and the patient's first name: what the person already sees when they enter. No ids but the access's.
    res.json({ success: true, data: { choices: liveChoices(entry).map(a => ({ accessId: a.id, orgName: a.org_name, firstName: a.first_name })) } });
});

router.post('/portal-api/auth/choose', chooseLimiter, validate(z.object({ accessId: requiredText(64) }).strict()), (req, res) => {
    const token = readCookie(req, PICK_COOKIE);
    const entry = choice.find(token);
    if (!entry) {
        record({ ip: req.ip }, { action: 'login_choice_failed', entity: 'session', changes: { reason: 'sin-espera' } });
        throw expired();
    }
    const list = liveChoices(entry);
    const access = list.find(a => a.id === req.body.accessId);
    if (!access) {
        choice.registerWrongPick(token);
        record({ ip: req.ip }, { action: 'login_choice_failed', entity: 'session', changes: { reason: 'fuera-de-la-lista' } });
        throw new HttpError(403, 'Ese consultorio no está entre los tuyos', 'FORBIDDEN');
    }
    choice.spend(token);
    if (entry.method === 'google') portal.bindGoogleAccount(access.id, entry.proof.sub); // links only the access that was chosen
    portal.touchLogin(access.id);
    setCookie(res, PORTAL_COOKIE, portal.createSession(access.id), { maxAgeSec: PORTAL_SESSION_DAYS * 86400 });
    clearCookie(res, PICK_COOKIE, '/portal-api/auth');
    // Nothing is written in the consultorio's history: choosing leaves exactly what a normal Google login leaves (nothing),
    // so its admin cannot tell that this patient has another consultorio, nor how many (H-06).
    res.json({ success: true });
});

module.exports = router;
