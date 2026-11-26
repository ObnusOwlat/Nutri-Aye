// Pausa y reactivación a mano de un acceso del portal (el nutricionista decide). Una pausa a mano no se
// reactiva sola cuando sube el cupo: solo cuando lo pide alguien. Ver lib/subscription-state.js.
const { db } = require('../db/connection');
const { nowIso, notFound } = require('../lib/http');
const portal = require('./portal');
const { checkSeat } = require('./seat-check');

const stmts = {
    pauseByHand: db.prepare(`
        UPDATE patient_portal_access SET paused_at = COALESCE(paused_at, @now), paused_reason = 'manual', paused_by = @userId
        WHERE id = @id AND deactivated_at IS NULL
    `),
    clearPause: db.prepare('UPDATE patient_portal_access SET paused_at = NULL, paused_reason = NULL, paused_by = NULL WHERE id = ?')
};

const activeAccessOr404 = (ctx, patientId) => {
    const access = portal.accessFor(ctx, patientId);
    if (!access || access.deactivated_at) throw notFound('Acceso al portal');
    return access;
};

// Pausa a mano: no borra nada, el paciente ve "Acceso pausado" hasta que se reactive
function pauseByHand(ctx, patientId) {
    const access = activeAccessOr404(ctx, patientId);
    stmts.pauseByHand.run({ id: access.id, now: nowIso(), userId: ctx.userId });
    return portal.accessFor(ctx, patientId);
}

// Reactiva: vuelve a contar una licencia, así que pasa por el mismo control de cupo que habilitar
function reactivateByHand(ctx, patientId) {
    const access = activeAccessOr404(ctx, patientId);
    if (!access.paused_at) return access;
    checkSeat(ctx.orgId);
    stmts.clearPause.run(access.id);
    return portal.accessFor(ctx, patientId);
}

module.exports = { pauseByHand, reactivateByHand };
