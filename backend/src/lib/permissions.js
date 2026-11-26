// Who can do what. Everyone in a consultorio can read its data; writing
// depends on the role. One table, checked before every route.
const ROLES = ['admin', 'nutricionista', 'recepcion'];

const GROUPS = {
    admin: ['admin'],
    clinical: ['admin', 'nutricionista'],
    front: ['admin', 'nutricionista', 'recepcion']
};

// [path pattern, group, applies to reads too?] - first match wins
const RULES = [
    [/^\/api\/users(\/|$)/i, 'admin', true],
    [/^\/api\/activity(\/|$)/i, 'admin', true],
    [/^\/api\/backup(\/|$)/i, 'admin', true],
    [/^\/billing-api\/(company|pdf-config)(\/|$)/i, 'admin', false],
    // Training: the series really done are clinical data, as the ticks are
    [/^\/api\/patients\/[^/]+\/workouts(\/|$)/i, 'clinical', true],
    [/^\/api\/patients\/[^/]+\/(metrics|conditions|plans|progress|targets|cycle|evaluations)(\/|$)/i, 'clinical', false],
    // The clinical history (anamnesis): read and written by clinical staff only; the front desk does not see it
    [/^\/api\/patients\/[^/]+\/anamnesis(\/|$)/i, 'clinical', true],
    // Portal access and the exercises ticked from it: the nutricionista's decision, not the front desk's
    [/^\/api\/patients\/[^/]+\/(portal|exercise-checks|meal-checks|water|progression)(\/|$)/i, 'clinical', true],
    [/^\/api\/(diet-templates|activity-templates|day-templates|migration)(\/|$)/i, 'clinical', false],
    [/^\/api\/(recipes|ingredients|planner)(\/|$)/i, 'clinical', false],
    [/^\/api\/label-scans(\/|$)/i, 'clinical', true], // a photo of a label is only for whoever creates foods
    [/^\/api\/barcodes(\/|$)/i, 'clinical', true], // same for a barcode lookup
    // Tu plan: the consultorio reads its own plan; the front desk does not manage it
    [/^\/api\/subscription(\/|$)/i, 'clinical', true],
    [/^\/api\/patients(\/|$)/i, 'front', false],
    [/^\/billing-api(\/|$)/i, 'front', false]
];

const isRead = (method) => method === 'GET' || method === 'HEAD';

// The rules see the path as Express routes it: decoded, in lower case, one slash between segments, no trailing
// slash. A path that does not decode is refused.
function normalize(path) {
    let decoded;
    try { decoded = decodeURIComponent(path); } catch { return null; }
    return decoded.toLowerCase().replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1');
}

function isAllowed(role, method, path) {
    const clean = normalize(path);
    if (clean === null) return false;
    const rule = RULES.find(([pattern]) => pattern.test(clean));
    if (!rule) return true;
    const [, group, appliesToReads] = rule;
    if (isRead(method) && !appliesToReads) return true;
    return GROUPS[group].includes(role);
}

module.exports = { ROLES, isAllowed, normalize };
