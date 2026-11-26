// Platform (Ariel): own login, consultorios list, alta con prueba gratis y ficha. See ~/.claude/plans/licencias-contrato.md
const express = require('express');
const rateLimit = require('express-rate-limit');
const auth = require('../repos/auth');
const platform = require('../repos/platform-auth');
const subs = require('../repos/subscriptions');
const staff = require('../repos/platform-staff');
const { db } = require('../db/connection');
const { HttpError, badRequest, notFound } = require('../lib/http');
const { temporaryPassword } = require('../lib/passwords');
const { setPlatformCookie, clearPlatformCookie, readCookie, PLATFORM_COOKIE } = require('../middleware/auth');
const { validate } = require('../validation');
const schemas = require('../validation/auth');

const router = express.Router();

// The contact becomes admin of the new consultorio. A new email gets a temporary password (returned once).
// A known email is never added in silence: without confirmation it answers 409 with the consultorios that account
// already has. With confirmation: an account that never finished its temporary password gets a new one (sessions
// closed, so whoever prepared it loses access); an account already in use is added without touching its password.
function contactAsAdmin(orgId, email, confirmado) {
    const existente = auth.findUserByEmail(email);
    if (!existente) {
        const password = temporaryPassword();
        const user = auth.createUser({ email, name: email.split('@')[0].slice(0, 100), password, mustChangePassword: true });
        auth.addMembership(user.id, orgId, 'admin');
        return { password };
    }
    if (!confirmado) {
        const consultorios = auth.membershipsOf(existente.id).map(m => m.orgName);
        throw new HttpError(409, 'Ese correo ya tiene una cuenta. Confirmá que la agregás como admin de este consultorio.', 'CUENTA_EXISTENTE', { consultorios });
    }
    if (existente.must_change_password) {
        const password = temporaryPassword();
        auth.setPassword(existente.id, password, { mustChange: true });
        auth.revokeUserSessions(existente.id);
        auth.addMembership(existente.id, orgId, 'admin');
        return { password };
    }
    auth.addMembership(existente.id, orgId, 'admin');
    return { password: null };
}

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 20, skipSuccessfulRequests: true, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ success: false, error: 'Demasiados intentos. Esperá unos minutos.', code: 'TOO_MANY_ATTEMPTS' })
});

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Same error for a wrong password and for a user who is not platform staff: it reveals nothing
router.post('/platform-api/login', loginLimiter, (req, res) => {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string') throw badRequest('Faltan el correo o la clave');
    const user = auth.checkCredentials(email.trim().toLowerCase(), password);
    if (!user || !platform.isPlatformUser(user.id)) throw new HttpError(401, 'Correo o clave incorrectos', 'UNAUTHENTICATED');
    // Same rule as the consultorio login: a user who enters only with Google does not get in with the password
    if (user.password_login === 0) throw new HttpError(403, 'Este usuario entra solo con Google', 'GOOGLE_ONLY');
    const token = platform.createPlatformSession({ userId: user.id, ip: req.ip, userAgent: req.headers['user-agent'] });
    setPlatformCookie(res, token);
    // Con clave temporal sin cambiar, la sesión solo puede cambiar la clave (ver middleware/auth.js)
    res.json({ success: true, data: { user: { id: user.id, name: user.name, email: user.email }, mustChangePassword: !!user.must_change_password } });
});

// Cambio de la clave propia (obligatorio con la temporal). Cierra todas las sesiones de la cuenta: también esta.
router.post('/platform-api/password', validate(schemas.changePassword), (req, res) => {
    const user = auth.getUser(req.platform.userId);
    if (!auth.checkCredentials(user.email, req.body.currentPassword)) throw badRequest('La clave actual no es correcta');
    auth.setPassword(user.id, req.body.newPassword, { mustChange: false });
    auth.revokeUserSessions(user.id);
    clearPlatformCookie(res);
    res.json({ success: true, data: { relogin: true } });
});

router.post('/platform-api/logout', (req, res) => {
    platform.revokePlatformSession(readCookie(req, PLATFORM_COOKIE));
    clearPlatformCookie(res);
    res.json({ success: true, data: {} });
});

router.get('/platform-api/me', (req, res) => {
    res.json({ success: true, data: { user: { id: req.platform.userId, name: req.platform.name, email: req.platform.email } } });
});

// Consultorios with plan, seats in use and state (read from the dates, today)
router.get('/platform-api/orgs', (req, res) => {
    res.json({ success: true, data: { orgs: subs.listOrgs() } });
});

// Alta con prueba gratis: a consultorio needs a contact email and phone to start the trial.
// The contact email also becomes its admin, in the same transaction: if any step fails, nothing is created.
router.post('/platform-api/orgs', (req, res) => {
    const { name, contactEmail, contactPhone } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) throw badRequest('Falta el nombre del consultorio');
    if (typeof contactEmail !== 'string' || !EMAIL.test(contactEmail.trim())) throw badRequest('Falta un correo de contacto válido');
    if (typeof contactPhone !== 'string' || !contactPhone.trim()) throw badRequest('Falta un teléfono de contacto');
    const email = contactEmail.trim().toLowerCase();
    const ctx = { userId: req.platform.userId, ip: req.ip };
    const { org, subscription, password } = db.transaction(() => {
        const created = auth.createOrganization(name.trim());
        const sub = subs.startTrial(created.id, { contactEmail: email, contactPhone: contactPhone.trim() }, ctx.userId);
        subs.audit(ctx, created.id, 'create', created.id, { name: [null, created.name], state: [null, 'trial'] });
        return { org: created, subscription: sub, password: contactAsAdmin(created.id, email, req.body.confirmarCuenta === true).password };
    })();
    res.status(201).json({
        success: true,
        data: {
            orgId: org.id, state: 'trial', trialEndsAt: subscription.trial_ends_at,
            adminEmail: email, temporaryPassword: password
        }
    });
});

// Ficha: subscription, payments and the accesses that hold a seat (no names, no clinical data)
router.get('/platform-api/orgs/:orgId', (req, res) => {
    const org = auth.getOrganization(req.params.orgId);
    if (!org) throw notFound('Consultorio');
    const sub = subs.subscriptionOf(org.id);
    res.json({
        success: true,
        data: {
            org: { id: org.id, name: org.name },
            subscription: subs.serializeSubscription(sub),
            payments: subs.payments(org.id).map(subs.serializePayment),
            // Ids and state only: the platform counts licencias, it does not see who the patients are
            accessesUsed: subs.seatHolders(org.id).map(a => ({ id: a.id, enabledAt: a.enabledAt, pausedReason: a.pausedReason }))
        }
    });
});

// Más personal de plataforma, creado por uno que ya lo es (el primero sale de la terminal)
router.post('/platform-api/staff', (req, res) => {
    const { email, name, password } = req.body || {};
    if (typeof email !== 'string' || !EMAIL.test(email.trim())) throw badRequest('Falta un correo válido');
    if (typeof password !== 'string' || password.length < 8) throw badRequest('La clave tiene que tener al menos 8 caracteres');
    if (!auth.findUserByEmail(email.trim().toLowerCase()) && (typeof name !== 'string' || !name.trim())) {
        throw badRequest('Falta el nombre para la cuenta nueva');
    }
    try {
        const userId = staff.addStaff({ email, name: name ?? '', password }, req.platform.userId);
        res.status(201).json({ success: true, data: { userId } });
    } catch (err) {
        throw new HttpError(409, err.message, 'CONFLICT');
    }
});

module.exports = router;
