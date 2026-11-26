const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// Set before the app loads: behind Caddy, the proxy (loopback) is trusted and X-Forwarded-For is the client's address
process.env.TRUST_PROXY = 'loopback';
const request = require('supertest');
const { app } = require('./helpers');
const { db } = require('../src/db/connection');

const BACKEND = path.join(__dirname, '..');
// Config is read once per process: each case runs in its own child process with its own environment
const trustOf = (env) => JSON.parse(execFileSync(process.execPath, ['-e', 'console.log(JSON.stringify(require("./src/config").TRUST_PROXY))'], {
    cwd: BACKEND, env: { PATH: process.env.PATH, ...env }
}).toString());

const failedLogin = (forwardedFor) => request(app).post('/api/auth/login')
    .set('X-Forwarded-For', forwardedFor).send({ email: 'nadie@ejemplo.com', password: 'otra-clave' });
const lastLoginFailedIp = () => db.prepare("SELECT ip FROM audit_log WHERE action = 'login_failed' ORDER BY rowid DESC LIMIT 1").get().ip;

test('TRUST_PROXY: loopback in production, false in local, and an explicit value wins', () => {
    assert.equal(trustOf({}), false);
    assert.equal(trustOf({ NODE_ENV: 'production' }), 'loopback');
    assert.equal(trustOf({ NODE_ENV: 'production', TRUST_PROXY: 'false' }), false);
    assert.equal(trustOf({ TRUST_PROXY: '2' }), 2);
    assert.equal(trustOf({ TRUST_PROXY: 'true' }), true);
    assert.equal(trustOf({ TRUST_PROXY: '10.0.0.1' }), '10.0.0.1');
});

test('the app trusts the proxy only: loopback is trusted, other addresses are not', () => {
    assert.equal(app.get('trust proxy'), 'loopback');
    const trusted = app.get('trust proxy fn');
    assert.equal(trusted('127.0.0.1', 0), true);
    assert.equal(trusted('203.0.113.7', 0), false);
});

test('the audit log records the client from X-Forwarded-For when the proxy (loopback) sends it', async () => {
    const res = await failedLogin('203.0.113.7');
    assert.equal(res.status, 401);
    assert.equal(lastLoginFailedIp(), '203.0.113.7');
});

test('the login rate limit is per client: one client blocked does not block another, and no validation error is logged', async () => {
    const logged = [];
    const original = console.error;
    console.error = (...args) => { logged.push(args.map(String).join(' ')); };
    try {
        for (let i = 0; i < 20; i++) assert.equal((await failedLogin('198.51.100.1')).status, 401);
        assert.equal((await failedLogin('198.51.100.1')).status, 429);
        assert.equal((await failedLogin('198.51.100.2')).status, 401);
    } finally {
        console.error = original;
    }
    assert.equal(logged.filter(line => line.includes('ERR_ERL')).length, 0, logged.join('\n'));
});
