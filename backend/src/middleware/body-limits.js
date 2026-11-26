// Reading the body of a request: how much, and only after origin and session were checked (app.js puts this after
// `authenticate`). The limit depends on who sends it and where to; a request over its limit is refused from the
// Content-Length header, or while it is read when it comes in chunks, and its body is never parsed.
const express = require('express');
const { HttpError } = require('../lib/http');
const { normalize } = require('../lib/permissions');

const KB = 1024;
const MB = 1024 * KB;

// Measured against the schemas' own maximums (a worst case, not the typical body; R90-01). In bytes of JSON:
//  - weekly activity plan, 7 days x 30 exercises with 200-character names in 3-byte letters: ~330 KB
//  - invoice of 200 lines with 500-character descriptions in 3-byte letters and 5.000 of notes: ~330 KB
//  - week of the planner (#87): 420 recipes x 40 custom lines with 64-character ids: ~1,7 MB
//  - patient photo or PDF logo: 500.000 characters of base64
const LIMITS = {
    small: 64 * KB,     // no session (login, setup, Google), the patient's portal and the platform: forms of a few fields
    normal: 512 * KB,   // every other route of a logged-in user
    plan: 2 * MB,       // the planner week, the patient's plans and the diet templates: lists of meals with their lines
    image: 1 * MB,      // patient file (photo) and PDF settings (logo): up to 500.000 characters of base64 each
    foods: 5 * MB,      // bulk food load: its count (20.000) is checked in routes/ingredients.js
    big: 20 * MB        // backup, browser data and label photos: only the roles that those routes allow reach this
};

const BIG = /^\/api\/(backup\/import|migration\/browser-data|label-scans)(\/|$)/;
const IMAGE = /^\/api\/patients(\/[^/]+)?$|^\/billing-api\/pdf-config$/;
const PLAN = /^\/api\/planner\/[^/]+$|^\/api\/patients\/[^/]+\/plans(\/[^/]+)?$|^\/api\/diet-templates(\/[^/]+)?$/;

// Only these methods carry a body that a route reads (R90-02): a GET or HEAD with a body is never parsed.
// The one DELETE that reads its body is the push unsubscribe of the portal.
const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH']);
const hasBody = (method, path) => BODY_METHODS.has(method) || (method === 'DELETE' && path === '/portal-api/push/subscription');

function limitFor(req, path) {
    if (/^\/api\/ingredients\/bulk$/.test(path)) return ['foods', LIMITS.foods];
    if (!req.auth || path.startsWith('/portal-api/') || path.startsWith('/platform-api/')) return ['small', LIMITS.small];
    if (BIG.test(path)) return ['big', LIMITS.big];
    if (IMAGE.test(path)) return ['image', LIMITS.image];
    if (PLAN.test(path)) return ['plan', LIMITS.plan];
    return ['normal', LIMITS.normal];
}

const parsers = Object.fromEntries(Object.entries(LIMITS).map(([name, limit]) => [name, express.json({ limit })]));

const size = (bytes) => (bytes >= MB ? `${Math.round(bytes / MB)} MB` : `${Math.round(bytes / KB)} KB`);
const tooLarge = (name, limit) => new HttpError(413, name === 'foods'
    ? 'La carga de alimentos no puede pasar de 5 MB: dividila en partes'
    : `La solicitud no puede pasar de ${size(limit)}`, 'PAYLOAD_TOO_LARGE');

// Big bodies (backup, browser data, label photos, food loads) are read three at a time: 15 of 20 MB together took
// 2,6 GB and 31 s of a frozen server. The rest are told to try again; the slot is freed when the answer ends.
const MAX_HEAVY = 3;
let heavy = 0;
function takeSlot(res) {
    heavy++;
    let freed = false;
    const free = () => { if (!freed) { freed = true; heavy--; } };
    res.on('finish', free);
    res.on('close', free);
}

function readBody(req, res, next) {
    const path = normalize(req.path);
    if (path === null || !hasBody(req.method, path)) return next();
    const [name, limit] = limitFor(req, path);
    if (Number(req.headers['content-length'] || 0) > limit) return next(tooLarge(name, limit));
    if (name === 'big' || name === 'foods') {
        if (heavy >= MAX_HEAVY) return next(new HttpError(429, 'Hay otras cargas grandes en curso: probá de nuevo en unos segundos', 'BUSY'));
        takeSlot(res);
    }
    parsers[name](req, res, (err) => (err?.type === 'entity.too.large' ? next(tooLarge(name, limit)) : next(err)));
}

module.exports = { readBody, limitFor, LIMITS };
