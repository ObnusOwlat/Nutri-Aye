// Who may pick which consultorio after proving who they are (H-06: the same email enabled in more than one).
// A person who proved their identity gets a short wait (10 minutes, one use, in memory: one process, one clinic;
// a restart only asks them to sign in again). They can claim only the accesses that their proof covers, and nothing
// is linked, touched or written in an access they did not choose.
//
// `method` says how they proved it. Google today. The patient will also be able to enter with a password (later,
// together with the email service): that method adds its own rule to RULES and its own proof; everything else
// (the wait, the list, the choice, the history) stays as it is.
const crypto = require('crypto');
const { sha256 } = require('../lib/passwords');

const TTL_MS = 10 * 60 * 1000;
const MAX_WAITING = 2000;
const MAX_WRONG_PICKS = 5;

// rule(accessRow, proof) -> whether this proof covers this access
const RULES = {
    // The Google account already linked to the access, or an unlinked one when Google vouches for the email
    google: (access, { sub, vouches }) => access.google_sub === sub || (!access.google_sub && vouches),
    // The password opened exactly these accesses (verified one by one: each consultorio has its own row)
    password: (access, { verifiedIds }) => verifiedIds.includes(access.id)
};

const waiting = new Map(); // token hash -> { method, proof, accessIds, expiresAt, wrong }

const claimable = (method, accesses, proof) => accesses.filter(access => RULES[method](access, proof));

function prune(now = Date.now()) {
    for (const [key, entry] of waiting) if (entry.expiresAt <= now) waiting.delete(key);
    while (waiting.size >= MAX_WAITING) waiting.delete(waiting.keys().next().value);
}

// Returns the token for the cookie. `accesses` are the rows the person may claim (see claimable()).
function wait(method, proof, accesses) {
    prune();
    const token = crypto.randomBytes(32).toString('base64url');
    waiting.set(sha256(token), { method, proof, accessIds: accesses.map(a => a.id), expiresAt: Date.now() + TTL_MS, wrong: 0 });
    return token;
}

function find(token) {
    if (!token) return null;
    const entry = waiting.get(sha256(token));
    if (!entry || entry.expiresAt <= Date.now()) return null;
    return entry;
}

// The entry is spent whether or not the choice works out: one use
const spend = (token) => waiting.delete(sha256(token));
const registerWrongPick = (token) => {
    const entry = find(token);
    if (entry && ++entry.wrong >= MAX_WRONG_PICKS) spend(token);
};

// The password (or the access) changed: waits that were won with the old password can no longer open anything.
// Google waits do not depend on it and stay.
function dropForAccess(accessId, method = 'password') {
    for (const [key, entry] of waiting) if (entry.method === method && entry.accessIds.includes(accessId)) waiting.delete(key);
}

const expireAll = () => waiting.clear(); // for the tests

module.exports = { claimable, wait, find, spend, registerWrongPick, dropForAccess, expireAll, RULES };
