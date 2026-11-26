// Patient portal: enter with a password, and set or recover it by email (/portal-api/auth/password*, /portal-api/password).
// The password belongs to each access (one per consultorio); the link in the email proves the mailbox, like Google does.
// Answers never say whether an email has an access. Emails carry no clinical data (lib/mailer.js).
const express = require('express');
const portal = require('../repos/portal');
const choice = require('../repos/portal-choice');
const pw = require('../repos/portal-password');
const google = require('../lib/google-oidc');
const { mailer } = require('../lib/mailer');
const { linkMail, changedMail } = require('../lib/portal-mail');
const { createCounter, createEscalating, hashKey } = require('../lib/attempts');
const { setCookie } = require('../lib/portal-cookies');
const { PORTAL_COOKIE, requirePatient } = require('../middleware/portal-patient');
const { PORTAL_SESSION_DAYS } = require('../config');
const { logger } = require('../lib/logger');
const { record } = require('../audit/log');
const { HttpError } = require('../lib/http');
const { validate } = require('../validation');
const schemas = require('../validation/portal-password');

const router = express.Router();
const PICK_COOKIE = 'nutri_pick';   // same wait as the Google login (routes/portal-choice.js)
const PICK_PATH = '/portal-api/auth';
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

const counters = {
    requestIp: createCounter({ max: 5, windowMs: HOUR }),
    requestEmail: createCounter({ max: 3, windowMs: HOUR }),   // counts emails that do not exist too: the limit tells nothing
    resetFails: createCounter({ max: 20, windowMs: 15 * MIN }),
    loginIp: createCounter({ max: 20, windowMs: 15 * MIN }),
    sessionFails: createCounter({ max: 10, windowMs: 15 * MIN }),
    email: createEscalating({ free: 9, windowMs: HOUR, baseMs: MIN, maxMs: 15 * MIN })   // slows down, never a hard lock
};
const resetLimits = () => Object.values(counters).forEach(c => c.reset());

// Emails go out after the answer, so the time does not say whether the address has an access.
const inflight = new Set();
function later(job) {
    const p = Promise.resolve().then(job).catch(err => logger.warn({ code: err.code }, 'Correo del portal: no se pudo preparar'));
    inflight.add(p);
    p.finally(() => inflight.delete(p));
}
const settled = () => Promise.all([...inflight]);
const tell = (email, mail) => later(() => mailer.configured && mailer.send({ to: email, ...mail }));

const tooMany = (msg = 'Demasiados intentos. Esperá unos minutos.') => new HttpError(429, msg, 'TOO_MANY_ATTEMPTS');
const badLink = () => new HttpError(400, 'El enlace venció o ya se usó. Pedí otro.', 'VALIDATION_ERROR');
const SAME_ANSWER = { success: true, data: { message: 'Si ese correo tiene acceso, te enviamos un enlace. Puede tardar unos minutos.' } };

// What the login page can offer
router.get('/portal-api/auth/methods', (req, res) => {
    res.json({ success: true, data: { google: google.isConfigured(), password: true, mail: mailer.configured } });
});

router.post('/portal-api/auth/password/request', validate(schemas.request), (req, res) => {
    if (!counters.requestIp.hit(req.ip)) throw tooMany();
    const email = req.body.email;
    const allowed = counters.requestEmail.hit(hashKey(email));   // silent when over: same answer
    res.status(202).json(SAME_ANSWER);
    later(async () => {
        if (!allowed || !mailer.configured || !pw.hasActiveAccess(email)) return;
        await mailer.send({ to: email, ...linkMail(pw.createToken(email)) });
    });
});

router.post('/portal-api/auth/password/reset', validate(schemas.reset), (req, res) => {
    const { token, password } = req.body;
    const fail = () => { counters.resetFails.hit(req.ip); return badLink(); };   // only failures count
    if (counters.resetFails.full(req.ip)) throw tooMany();
    const email = pw.peekToken(token);
    if (!email) throw fail();
    const problem = pw.checkPassword(password, email);
    if (problem) throw new HttpError(400, problem, 'VALIDATION_ERROR');   // the link is not spent: they can try again
    if (!pw.setPasswordWithToken(token, password, { ip: req.ip })) throw fail();   // spends the link and sets the password together
    counters.email.clear(hashKey(email));   // using the link clears the login slowdown
    tell(email, changedMail());
    res.json({ success: true });
});

router.post('/portal-api/auth/password', validate(schemas.login), (req, res) => {
    const emailKey = hashKey(req.body.email);
    const waitMs = counters.email.waitMs(emailKey);
    if (waitMs > 0) {
        res.set('Retry-After', String(Math.ceil(waitMs / 1000)));
        throw tooMany('Demasiados intentos con ese correo. Probá en unos minutos, entrá con Google o pedí un enlace para cambiar tu clave.');
    }
    if (counters.loginIp.full(req.ip)) throw tooMany();
    const matches = pw.verifyLogin(req.body.email, req.body.password);
    if (!matches.length) {
        counters.loginIp.hit(req.ip);
        counters.email.fail(emailKey);
        record({ ip: req.ip }, { action: 'portal_login_failed', entity: 'session', changes: { method: 'password' } });   // no consultorio
        throw new HttpError(401, 'Correo o clave incorrectos', 'PORTAL_UNAUTHENTICATED');
    }
    counters.email.clear(emailKey);   // the IP's failures are NOT cleared by a good login: it would restart the count of someone with an account of their own
    if (matches.length > 1) {
        // Nothing is touched until the person chooses (H-06)
        const token = choice.wait('password', { verifiedIds: matches.map(a => a.id), email: req.body.email.trim().toLowerCase() }, matches);
        setCookie(res, PICK_COOKIE, token, { maxAgeSec: 10 * 60, path: PICK_PATH });
        return res.json({ success: true, data: { choose: true } });
    }
    portal.touchLogin(matches[0].id);   // like Google: a good login leaves nothing in the consultorio's history
    setCookie(res, PORTAL_COOKIE, portal.createSession(matches[0].id), { maxAgeSec: PORTAL_SESSION_DAYS * 86400 });
    res.json({ success: true });
});

// With a session: the first password (needs a recent login) or a change (needs the current password).
router.put('/portal-api/password', requirePatient, validate(schemas.change), (req, res) => {
    const key = req.portal.accessId;
    if (counters.sessionFails.full(key)) throw tooMany();
    const done = pw.setPasswordFromSession(req.portal, req.body.password, req.body.current, req.ip);
    if (!done.ok) {
        if (done.reason === 'clave' || done.reason === 'varias') throw new HttpError(400, done.message, 'VALIDATION_ERROR');
        counters.sessionFails.hit(key);
        if (done.reason === 'reciente') throw new HttpError(403, 'Por seguridad, volvé a entrar con Google y creá tu clave enseguida', 'PORTAL_REAUTH');
        throw new HttpError(403, 'Para cambiar tu clave escribí la actual o pedí un enlace por correo', 'PORTAL_BAD_CURRENT');
    }
    tell(done.email, changedMail());
    res.json({ success: true });
});

module.exports = router;
module.exports.counters = { ...counters, email: { ...counters.email, fail: (k) => counters.email.fail(hashKey(k)), size: counters.email.size } };
module.exports.resetLimits = resetLimits;
module.exports.settled = settled;
