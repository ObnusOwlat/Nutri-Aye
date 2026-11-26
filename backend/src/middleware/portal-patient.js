// The patient's session on /portal-api: the cookie nutri_pid, read by every portal route that needs a patient.
const { HttpError } = require('../lib/http');
const portal = require('../repos/portal');
const { readCookie } = require('./auth');

const PORTAL_COOKIE = 'nutri_pid';

// Session of the patient, or 401; 403 while the access is paused. Sets req.portal = { patientId, orgId, firstName, orgName, accessId }
function requirePatient(req, res, next) {
    const session = portal.resolveSession(readCookie(req, PORTAL_COOKIE));
    if (!session) return next(new HttpError(401, 'Iniciá sesión con tu cuenta de Google', 'PORTAL_UNAUTHENTICATED'));
    // Paused (licencias or the consultorio's subscription): the session stays, the data stays, nothing opens
    if (session.paused) return next(new HttpError(403, 'Acceso pausado. Consultá con tu nutricionista', 'PORTAL_PAUSED'));
    req.portal = session;
    next();
}

module.exports = { PORTAL_COOKIE, requirePatient };
