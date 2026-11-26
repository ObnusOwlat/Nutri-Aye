// Login with Google, server side: authorization code + PKCE + state.
// The browser only follows redirects; no Google script runs on the page.
// google-auth-library checks the id_token (signature, iss, aud, exp).
const crypto = require('crypto');
const { OAuth2Client } = require('google-auth-library');
const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, PUBLIC_URL } = require('../config');

// Each login has its own callback: the patient's portal and the staff never share a flow or a cookie
const CALLBACK_PATH = '/portal-api/auth/google/callback';
const STAFF_CALLBACK_PATH = '/api/auth/google/callback';
const SCOPES = ['openid', 'email', 'profile'];

// Tests replace the client with a fake (setClientForTests); production builds it from .env
let client = null;

const isConfigured = () => client !== null || !!(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET);

function getClient() {
    if (!client) client = new OAuth2Client(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET);
    return client;
}

const base64url = (buffer) => buffer.toString('base64url');

// New login attempt: the state and the PKCE verifier go back to us in a short cookie
function startLogin({ redirectPath = CALLBACK_PATH } = {}) {
    const state = base64url(crypto.randomBytes(24));
    const verifier = base64url(crypto.randomBytes(32));
    const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
    const url = getClient().generateAuthUrl({
        redirect_uri: `${PUBLIC_URL}${redirectPath}`,
        access_type: 'online',
        scope: SCOPES,
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        prompt: 'select_account'
    });
    return { url, state, verifier };
}

// { sub, email, emailVerified, hd } of the Google account that finished the login.
// hd is the Workspace domain of the account (absent for personal accounts).
async function exchangeCode({ code, codeVerifier, redirectPath = CALLBACK_PATH }) {
    const oauth = getClient();
    const { tokens } = await oauth.getToken({ code, codeVerifier, redirect_uri: `${PUBLIC_URL}${redirectPath}` });
    const ticket = await oauth.verifyIdToken({ idToken: tokens.id_token, audience: GOOGLE_CLIENT_ID });
    const payload = ticket.getPayload();
    if (!payload.sub) throw new Error('id_token sin sub');
    return { sub: payload.sub, email: payload.email, emailVerified: payload.email_verified === true, hd: payload.hd || null };
}

// Google only vouches for a mailbox it hosts: Gmail, or the Workspace domain of the account.
// Any other address with email_verified=true can belong to someone else now, so it may not
// be the first link of a patient (after that the link is the sub, not the email).
function vouchesForEmail({ email, hd }) {
    const domain = String(email || '').split('@')[1]?.toLowerCase();
    if (!domain) return false;
    return domain === 'gmail.com' || (!!hd && hd.toLowerCase() === domain);
}

// Equal strings of any length, without throwing (buffers of different sizes are simply not equal)
function sameSecret(a, b) {
    const x = Buffer.from(String(a));
    const y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function setClientForTests(fake) {
    client = fake;
}

module.exports = { isConfigured, startLogin, exchangeCode, vouchesForEmail, sameSecret, setClientForTests, CALLBACK_PATH, STAFF_CALLBACK_PATH };
