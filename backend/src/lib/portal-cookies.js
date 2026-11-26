// Cookies of the patient portal (/portal-api): HttpOnly, SameSite=Lax, only sent to the portal's own paths.
const { COOKIE_SECURE } = require('../config');

function setCookie(res, name, value, { maxAgeSec, path = '/portal-api' }) {
    const attrs = [`${name}=${value}`, 'HttpOnly', 'SameSite=Lax', `Path=${path}`, `Max-Age=${maxAgeSec}`];
    if (COOKIE_SECURE) attrs.push('Secure');
    res.append('Set-Cookie', attrs.join('; '));
}

const clearCookie = (res, name, path = '/portal-api') => setCookie(res, name, '', { maxAgeSec: 0, path });

module.exports = { setCookie, clearCookie };
