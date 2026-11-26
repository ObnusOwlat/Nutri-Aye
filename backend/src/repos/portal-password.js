// Clave del paciente (por acceso). Solo se guarda el hash (scrypt). La nutricionista no la fija ni la ve.
// Se fija con el enlace del correo, o desde el portal: la primera con un ingreso reciente, un cambio con la clave actual.
const crypto = require('crypto');
const { db } = require('../db/connection');
const { record } = require('../audit/log');
const { hashPassword, verifyPassword, sha256 } = require('../lib/passwords');
const { newId } = require('../lib/http');
const choice = require('./portal-choice');

const TOKEN_MINUTES = 30;
const FRESH_MINUTES = 15;   // la primera clave desde la sesión exige un ingreso de menos de 15 minutos
const PURGE_DAYS = 7;
const MIN_LENGTH = 10;
const MAX_LENGTH = 200;
const VERIFY_SLOTS = 3;   // verificaciones de clave por ingreso, siempre las mismas: el tiempo no dice cuántos consultorios tiene el correo
const DUMMY_HASH = hashPassword('relleno-para-igualar-el-tiempo');   // entrar con un correo inexistente cuesta lo mismo

const norm = (email) => String(email || '').trim().toLowerCase();
const minutesFromNow = (m) => new Date(Date.now() + m * 60000).toISOString();

const stmts = {
    activeByEmail: db.prepare(`
        SELECT a.id, a.org_id, a.patient_id, a.google_email, a.password_hash
        FROM patient_portal_access a
        JOIN patients p ON p.id = a.patient_id AND p.deactivated_at IS NULL AND p.org_id = a.org_id
        JOIN organizations o ON o.id = a.org_id AND o.deactivated_at IS NULL
        WHERE a.google_email = ? AND a.deactivated_at IS NULL
    `),
    byId: db.prepare('SELECT id, org_id, patient_id, google_email, password_hash FROM patient_portal_access WHERE id = ? AND deactivated_at IS NULL'),
    setHash: db.prepare('UPDATE patient_portal_access SET password_hash = ?, password_set_at = ? WHERE id = ?'),
    clearHash: db.prepare('UPDATE patient_portal_access SET password_hash = NULL, password_set_at = NULL WHERE id = ?'),
    revokeAll: db.prepare('UPDATE portal_sessions SET revoked_at = ? WHERE access_id = ? AND revoked_at IS NULL'),
    revokeOthers: db.prepare('UPDATE portal_sessions SET revoked_at = ? WHERE access_id = ? AND id <> ? AND revoked_at IS NULL'),
    voidTokens: db.prepare('UPDATE portal_password_tokens SET used_at = ? WHERE email = ? AND used_at IS NULL'),
    insertToken: db.prepare('INSERT INTO portal_password_tokens (id, token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'),
    purge: db.prepare('DELETE FROM portal_password_tokens WHERE created_at < ?'),
    spend: db.prepare('UPDATE portal_password_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING email')
};

// null si sirve; si no, el mensaje para el paciente
function checkPassword(password, email) {
    if (typeof password !== 'string' || password.trim() === '') return 'La clave no puede estar vacía';
    if (password.length < MIN_LENGTH) return `La clave tiene que tener al menos ${MIN_LENGTH} caracteres`;
    if (password.length > MAX_LENGTH) return `La clave no puede pasar de ${MAX_LENGTH} caracteres`;
    if (norm(password) === norm(email)) return 'La clave no puede ser tu correo';
    return null;
}

// Borra la clave de un acceso, cierra sus sesiones e invalida los enlaces pendientes de esos correos.
// Lo llaman enable() (correo nuevo o reactivación), disable() y la importación de un respaldo.
function clearCredentials(accessId, emails = []) {
    db.transaction(() => {
        const now = new Date().toISOString();
        stmts.clearHash.run(accessId);
        stmts.revokeAll.run(now, accessId);
        for (const email of new Set(emails.map(norm).filter(Boolean))) stmts.voidTokens.run(now, email);
    })();
    choice.dropForAccess(accessId);   // an enter-with-password wait won with the old password dies too
}

// Token para el enlace del correo. Uno nuevo invalida los anteriores de ese correo.
function createToken(email) {
    const e = norm(email);
    const now = new Date();
    stmts.voidTokens.run(now.toISOString(), e);
    stmts.purge.run(new Date(now.getTime() - PURGE_DAYS * 86400000).toISOString());
    const token = crypto.randomBytes(32).toString('base64url');
    stmts.insertToken.run(newId(), sha256(token), e, now.toISOString(), minutesFromNow(TOKEN_MINUTES));
    return token;
}

// El correo del enlace, y el enlace queda gastado. null si no existe, venció o ya se usó.
function consumeToken(token) {
    if (typeof token !== 'string' || !token) return null;
    return stmts.spend.get(new Date().toISOString(), sha256(token), new Date().toISOString())?.email ?? null;
}

// El correo del enlace sin gastarlo (para revisar la clave antes de consumirlo)
const peekToken = (token) => (typeof token === 'string' && token
    ? db.prepare('SELECT email FROM portal_password_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?').get(sha256(token), new Date().toISOString())?.email ?? null
    : null);

const hasActiveAccess = (email) => stmts.activeByEmail.all(norm(email)).length > 0;

// Siempre VERIFY_SLOTS verificaciones, con 0, 1 o varios accesos, con la clave buena o mala: el tiempo no revela cuántos
// consultorios tiene el correo (H-06). Las claves iguales (la misma que se fijó por enlace) cuentan una vez; los huecos
// se rellenan con un hash de relleno. Una clave de más de MAX_LENGTH se rechaza (no se recorta). El tope: 3 claves distintas por correo.
function verifyLogin(email, password) {
    const rows = stmts.activeByEmail.all(norm(email));
    const valid = typeof password === 'string' && password.length > 0 && password.length <= MAX_LENGTH;
    const text = valid ? password : '';
    const hashes = [...new Set(rows.map(a => a.password_hash).filter(Boolean))].slice(0, VERIFY_SLOTS);
    const matched = new Set();   // every hash this password opens (the same password set in two consultorios has two salts)
    for (let i = 0; i < VERIFY_SLOTS; i++) {
        const ok = verifyPassword(text, hashes[i] || DUMMY_HASH);
        if (ok && valid && hashes[i]) matched.add(hashes[i]);
    }
    return rows.filter(a => matched.has(a.password_hash));
}

const audit = (a, action, via, ip) => record({ orgId: a.org_id, userId: null, ip }, {
    action, entity: 'portal', entityId: a.id, patientId: a.patient_id, changes: { actor: 'paciente', accessId: a.id, via }
});

// Escribe la clave en todos los accesos activos del correo (uno por consultorio), cierra sus sesiones y anota en cada historial.
// Va dentro de la transacción de quien llama. Devuelve [{ id, orgId, email }].
function applyPassword(email, hash, via, ip) {
    const now = new Date().toISOString();
    return stmts.activeByEmail.all(norm(email)).map(a => {
        stmts.setHash.run(hash, now, a.id);
        stmts.revokeAll.run(now, a.id);
        audit(a, a.password_hash ? 'portal_password_reset' : 'portal_password_set', via, ip);
        return { id: a.id, orgId: a.org_id, email: a.google_email };
    });
}

const dropWaits = (touched) => touched.forEach(a => choice.dropForAccess(a.id));

// Por el enlace del correo (sin gastarlo). Para fijar la clave de un correo sin pasar por el enlace (pruebas, scripts).
function setPasswordForEmail(email, password, { via, ip = null }) {
    const hash = hashPassword(password);
    const touched = db.transaction(() => applyPassword(email, hash, via, ip))();
    dropWaits(touched);
    return touched;
}

const NO_ACCESS = Symbol('sin acceso');

// El enlace se gasta y la clave se fija en UNA transacción: si algo falla, el enlace sigue vigente. null si el enlace no
// sirve (no existe, venció, ya se usó o ya no hay acceso activo).
function setPasswordWithToken(token, password, { ip = null } = {}) {
    if (typeof token !== 'string' || !token) return null;
    const hash = hashPassword(password);
    let touched;
    try {
        touched = db.transaction(() => {
            const now = new Date().toISOString();
            const email = stmts.spend.get(now, sha256(token), now)?.email;
            if (!email) throw NO_ACCESS;
            const done = applyPassword(email, hash, 'enlace', ip);
            if (!done.length) throw NO_ACCESS;   // deshace también el gasto del enlace
            return { email, done };
        })();
    } catch (err) {
        if (err === NO_ACCESS) return null;
        throw err;
    }
    dropWaits(touched.done);
    return { email: touched.email, touched: touched.done };
}

// Desde la sesión: la primera clave (ingreso reciente) o un cambio (con la clave actual). Otras sesiones se cierran.
// Devuelve { ok: true, email } o { ok: false, reason: 'reciente' | 'actual' | 'clave' | 'varias' }
function setPasswordFromSession(session, password, current, ip = null) {
    const a = stmts.byId.get(session.accessId);
    if (!a) return { ok: false, reason: 'actual' };
    const problem = checkPassword(password, a.google_email);   // the email of the access, never one sent by the client
    if (problem) return { ok: false, reason: 'clave', message: problem };
    if (!a.password_hash) {
        const age = Date.now() - Date.parse(session.createdAt);
        if (!(age >= 0 && age <= FRESH_MINUTES * 60000)) return { ok: false, reason: 'reciente' };
    } else if (typeof current !== 'string' || !verifyPassword(current.slice(0, MAX_LENGTH), a.password_hash)) {
        return { ok: false, reason: 'actual' };
    }
    // The login checks at most VERIFY_SLOTS different passwords per email: a new different one beyond that would never open anything
    const others = new Set(stmts.activeByEmail.all(norm(a.google_email)).filter(x => x.id !== a.id).map(x => x.password_hash).filter(Boolean));
    if (others.size + 1 > VERIFY_SLOTS) return { ok: false, reason: 'varias', message: 'Ya tenés varias claves distintas para este correo. Pedí un enlace por correo ("Primera vez o olvidé mi clave") para dejar una sola.' };
    const hash = hashPassword(password);
    db.transaction(() => {
        const now = new Date().toISOString();
        stmts.setHash.run(hash, now, a.id);
        stmts.revokeOthers.run(now, a.id, session.sessionId);
        audit(a, a.password_hash ? 'portal_password_reset' : 'portal_password_set', 'sesion', ip);
    })();
    choice.dropForAccess(a.id);
    return { ok: true, email: a.google_email };
}

module.exports = {
    checkPassword, clearCredentials, createToken, consumeToken, peekToken, hasActiveAccess, verifyLogin, setPasswordForEmail, setPasswordWithToken, setPasswordFromSession,
    TOKEN_MINUTES, MIN_LENGTH, MAX_LENGTH
};
