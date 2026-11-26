// Consultorio users (admin only, see lib/permissions.js)
const express = require('express');
const auth = require('../repos/auth');
const users = require('../repos/users');
const { tracked, record } = require('../audit/log');
const { validate } = require('../validation');
const schemas = require('../validation/auth');
const { temporaryPassword } = require('../lib/passwords');
const { HttpError, notFound, conflict, badRequest } = require('../lib/http');
const platform = require('../repos/platform-auth');

const router = express.Router();

// Una cuenta que está solo en este consultorio y no es de plataforma: solo ahí un admin puede tocar su clave o su nombre
function soloDeEsteConsultorio(userId, orgId) {
    return auth.otrosConsultorios(userId, orgId) === 0 && !platform.isPlatformUser(userId);
}

const SOLO_DE_ESTE = () => new HttpError(403, 'Esta cuenta también está en otros consultorios: su clave y su nombre los cambia plataforma', 'FORBIDDEN');

function member(req) {
    const found = users.get(req.ctx.orgId, req.params.id);
    if (!found) throw notFound('Usuario');
    return found;
}

// The consultorio must always keep an active admin
function keepsAnAdmin(req, target, newRole) {
    const losesAdmin = target.role === 'admin' && target.active && newRole !== 'admin';
    if (losesAdmin && users.activeAdmins(req.ctx.orgId) <= 1) throw conflict('El consultorio tiene que tener al menos un administrador activo');
}

router.get('/api/users', (req, res) => {
    res.json({ success: true, data: users.list(req.ctx.orgId) });
});

// New email: creates the user with a temporary password (shown once).
// Email already registered: never shows that person's data and never adds them in silence. Only a person who was
// already in this consultorio and is deactivated comes back (reactivated with the role asked); anyone else goes to
// platform, which decides with explicit confirmation (see routes/platform.js).
router.post('/api/users', validate(schemas.userCreate), (req, res) => {
    const { name, email, role } = req.body;
    const existente = auth.findUserByEmail(email);
    if (!existente) {
        const password = temporaryPassword();
        const user = auth.createUser({ email, name, password, mustChangePassword: true });
        tracked(req.ctx, 'user', user.id, () => { auth.addMembership(user.id, req.ctx.orgId, role); return { id: user.id }; });
        return res.status(201).json({ success: true, data: { ...users.get(req.ctx.orgId, user.id), temporaryPassword: password } });
    }
    const propia = users.get(req.ctx.orgId, existente.id);
    if (propia?.active) throw conflict('Esa persona ya es usuaria de este consultorio');
    if (propia) {
        tracked(req.ctx, 'user', existente.id, () => { users.reactivate(req.ctx.orgId, existente.id); users.update(req.ctx.orgId, existente.id, { role }); return { id: existente.id }; });
        return res.json({ success: true, data: { reactivada: true } });
    }
    throw new HttpError(409, 'Ese correo ya tiene una cuenta. Pedile a plataforma que la agregue a tu consultorio.', 'CUENTA_EXISTENTE');
});

router.put('/api/users/:id', validate(schemas.userUpdate), (req, res) => {
    const target = member(req);
    // El nombre vive en la cuenta, no en el consultorio: si la cuenta está en otros, no se cambia desde acá
    if (req.body.name && !soloDeEsteConsultorio(target.id, req.ctx.orgId)) throw SOLO_DE_ESTE();
    if (req.body.role) keepsAnAdmin(req, target, req.body.role);
    res.json({ success: true, data: tracked(req.ctx, 'user', target.id, () => users.update(req.ctx.orgId, target.id, req.body)) });
});

// "Delete" = deactivate in this consultorio and close their sessions here
router.post('/api/users/:id/deactivate', (req, res) => {
    const target = member(req);
    if (target.id === req.ctx.userId) throw badRequest('No podés desactivarte a vos mismo');
    keepsAnAdmin(req, target, null);
    tracked(req.ctx, 'user', target.id, () => users.deactivate(req.ctx.orgId, target.id, req.ctx.userId));
    auth.revokeUserOrgSessions(target.id, req.ctx.orgId);
    res.json({ success: true, data: users.get(req.ctx.orgId, target.id) });
});

router.post('/api/users/:id/reactivate', (req, res) => {
    const target = member(req);
    tracked(req.ctx, 'user', target.id, () => users.reactivate(req.ctx.orgId, target.id));
    res.json({ success: true, data: users.get(req.ctx.orgId, target.id) });
});

// New temporary password; the user must change it at the next login
router.post('/api/users/:id/reset-password', (req, res) => {
    const target = member(req);
    if (!soloDeEsteConsultorio(target.id, req.ctx.orgId)) throw SOLO_DE_ESTE();
    const password = temporaryPassword();
    auth.setPassword(target.id, password, { mustChange: true });
    // The temporary password is the way back in: it works even if the clave had been switched off
    auth.setPasswordLogin(target.id, true);
    auth.revokeUserSessions(target.id);
    record(req.ctx, { action: 'password_reset', entity: 'user', entityId: target.id });
    res.json({ success: true, data: { temporaryPassword: password } });
});

module.exports = router;
