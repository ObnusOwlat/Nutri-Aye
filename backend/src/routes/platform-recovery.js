// Platform: a consultorio's only administrator forgot their password (H-07). Nobody else in the consultorio can reset it
// and there is no email service, so platform does it after checking the person by phone: it calls the number saved
// at the sign-up and types it here, and the server compares it with the one it has. The temporary password is shown once.
const express = require('express');
const rateLimit = require('express-rate-limit');
const auth = require('../repos/auth');
const users = require('../repos/users');
const platform = require('../repos/platform-auth');
const subs = require('../repos/subscriptions');
const { record } = require('../audit/log');
const { HttpError, badRequest, notFound } = require('../lib/http');
const { temporaryPassword } = require('../lib/passwords');

const router = express.Router();

// 10 tries per 15 minutes per platform account, right or wrong
const resetLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
    keyGenerator: (req) => `plataforma:${req.platform?.userId ?? 'sin-cuenta'}`,
    handler: (req, res) => res.status(429).json({ success: false, error: 'Demasiados intentos. Esperá unos minutos.', code: 'TOO_MANY_ATTEMPTS' })
});

// Same number whatever the format: +595 981 123 456, 0981 123 456 and 595981123456 end in the same 9 digits
const lastDigits = (phone) => String(phone ?? '').replace(/\D/g, '').slice(-9);
const samePhone = (a, b) => lastDigits(a).length === 9 && lastDigits(a) === lastDigits(b);

router.post('/platform-api/orgs/:orgId/reset-admin-password', resetLimiter, (req, res) => {
    const org = auth.getOrganization(req.params.orgId);
    if (!org) throw notFound('Consultorio');
    if (typeof req.body?.phone !== 'string' || !req.body.phone.trim()) throw badRequest('Falta el teléfono con el que verificaste a la persona');

    // A refusal is written without consultorio: the consultorio's history never shows an attempt about an account
    // that may be in other consultorios (nor why it was refused)
    const refuse = (status, message, reason, code = 'FORBIDDEN') => {
        record({ userId: req.platform.userId, ip: req.ip }, {
            action: 'password_reset_denied', entity: 'user', entityId: admin?.id ?? null, changes: { reason, orgId: org.id }
        });
        throw new HttpError(status, message, code);
    };

    const admins = users.list(org.id).filter(u => u.role === 'admin' && u.active);
    const admin = admins.length === 1 ? admins[0] : null;
    if (!admins.length) refuse(409, 'Este consultorio no tiene un administrador activo', 'sin-admin', 'CONFLICT');
    if (!admin) refuse(409, 'Este consultorio tiene más de un administrador: que lo resetee otro de ellos', 'varios-admins', 'CONFLICT');
    // The account must belong to this consultorio only and not be platform staff. The message does not say which.
    if (auth.otrosConsultorios(admin.id, org.id) > 0 || platform.isPlatformUser(admin.id)) {
        refuse(403, 'Esta cuenta no se puede resetear desde acá', 'cuenta-no-exclusiva');
    }
    const saved = subs.subscriptionOf(org.id)?.contact_phone;
    if (!saved) refuse(409, 'El alta de este consultorio no tiene teléfono: no hay con qué verificar', 'sin-telefono', 'CONFLICT');
    if (!samePhone(req.body.phone, saved)) refuse(403, 'El teléfono no coincide con el del alta', 'telefono');

    const password = temporaryPassword();
    auth.setPassword(admin.id, password, { mustChange: true });
    auth.setPasswordLogin(admin.id, true); // the temporary one is the way back in, even if the clave had been switched off
    auth.revokeUserSessions(admin.id);
    // In the consultorio's history, made by the platform account; the password is never written
    record({ orgId: org.id, userId: req.platform.userId, ip: req.ip }, {
        action: 'password_reset', entity: 'user', entityId: admin.id, changes: { via: [null, 'plataforma'] }
    });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: { temporaryPassword: password, email: admin.email, name: admin.name } });
});

module.exports = router;
