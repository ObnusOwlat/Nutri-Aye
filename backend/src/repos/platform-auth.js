// Platform staff (migration 31): who may use /platform-api, and their own sessions.
// A platform session never touches the consultorio sessions table: it has no org.
const crypto = require('crypto');
const { db } = require('../db/connection');
const { sha256 } = require('../lib/passwords');
const { newId, nowIso } = require('../lib/http');
const { SESSION_IDLE_HOURS, SESSION_MAX_DAYS } = require('../config');

const hours = (h) => h * 60 * 60 * 1000;

const stmts = {
    activeMember: db.prepare(`
        SELECT p.user_id, u.email, u.name FROM platform_users p
        JOIN users u ON u.id = p.user_id AND u.deactivated_at IS NULL
        WHERE p.user_id = ? AND p.deactivated_at IS NULL
    `),
    anyActive: db.prepare('SELECT COUNT(*) AS n FROM platform_users WHERE deactivated_at IS NULL'),
    insertMember: db.prepare('INSERT INTO platform_users (user_id, created_at, created_by) VALUES (?, ?, ?)'),
    insertSession: db.prepare(`
        INSERT INTO platform_sessions (id, token_hash, user_id, ip, user_agent, created_at, last_seen_at, expires_at)
        VALUES (@id, @tokenHash, @userId, @ip, @userAgent, @now, @now, @expiresAt)
    `),
    sessionByToken: db.prepare(`
        SELECT s.id AS session_id, s.user_id, s.last_seen_at, s.expires_at, u.email, u.name, u.must_change_password
        FROM platform_sessions s
        JOIN platform_users p ON p.user_id = s.user_id AND p.deactivated_at IS NULL
        JOIN users u ON u.id = s.user_id AND u.deactivated_at IS NULL
        WHERE s.token_hash = ? AND s.revoked_at IS NULL
    `),
    touchSession: db.prepare('UPDATE platform_sessions SET last_seen_at = ? WHERE id = ?'),
    revokeSession: db.prepare('UPDATE platform_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL'),
    deactivateMember: db.prepare('UPDATE platform_users SET deactivated_at = ? WHERE user_id = ? AND deactivated_at IS NULL')
};

const isPlatformUser = (userId) => Boolean(stmts.activeMember.get(userId));
const hasPlatformUsers = () => stmts.anyActive.get().n > 0;

function addPlatformUser(userId, createdBy = null) {
    stmts.insertMember.run(userId, nowIso(), createdBy);
}

function deactivatePlatformUser(userId) {
    stmts.deactivateMember.run(nowIso(), userId);
    db.prepare('UPDATE platform_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso(), userId);
}

// Same rules as consultorio sessions: closed after SESSION_IDLE_HOURS unused, always after SESSION_MAX_DAYS
function createPlatformSession({ userId, ip, userAgent }) {
    const token = crypto.randomBytes(32).toString('base64url');
    const now = new Date();
    stmts.insertSession.run({
        id: newId(), tokenHash: sha256(token), userId, ip: ip ?? null, userAgent: userAgent?.slice(0, 300) ?? null,
        now: now.toISOString(), expiresAt: new Date(now.getTime() + hours(24 * SESSION_MAX_DAYS)).toISOString()
    });
    return token;
}

// { userId, email, name, sessionId } or null
function resolvePlatformSession(token) {
    if (!token) return null;
    const row = stmts.sessionByToken.get(sha256(token));
    if (!row) return null;
    const now = Date.now();
    if (now > Date.parse(row.expires_at) || now - Date.parse(row.last_seen_at) > hours(SESSION_IDLE_HOURS)) {
        stmts.revokeSession.run(new Date(now).toISOString(), row.session_id);
        return null;
    }
    if (now - Date.parse(row.last_seen_at) > 60 * 1000) stmts.touchSession.run(new Date(now).toISOString(), row.session_id);
    return { userId: row.user_id, email: row.email, name: row.name, sessionId: row.session_id, mustChangePassword: !!row.must_change_password };
}

const revokePlatformSession = (token) => {
    const row = db.prepare('SELECT id FROM platform_sessions WHERE token_hash = ?').get(sha256(token));
    if (row) stmts.revokeSession.run(nowIso(), row.id);
};

module.exports = {
    isPlatformUser, hasPlatformUsers, addPlatformUser, deactivatePlatformUser,
    createPlatformSession, resolvePlatformSession, revokePlatformSession
};
