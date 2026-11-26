// Settings from the environment (see backend/.env.example)
const path = require('path');

// Empty or unset: null (the default applies). "true"/"false" and numbers keep their type; anything else is a string
function parseTrustProxy(value) {
    if (value === undefined || value === '') return null;
    if (value === 'true') return true;
    if (value === 'false') return false;
    if (/^\d+$/.test(value)) return Number(value);
    return value;
}

module.exports = {
    PORT: Number(process.env.PORT) || 3001,
    HOST: process.env.HOST || '127.0.0.1',   // only this machine unless configured
    DB_PATH: process.env.DB_PATH || path.join(__dirname, '..', 'db', 'database.sqlite'),
    // Automatic daily copy of the database (src/backup/daily.js): folder and how many to keep
    BACKUP_DIR: process.env.BACKUP_DIR || path.join(__dirname, '..', 'db', 'respaldos'),
    BACKUP_KEEP: Number(process.env.BACKUP_KEEP) || 30,
    PUBLIC_DIR: path.join(__dirname, '..', '..', 'frontend', 'public'),
    // Sessions: closed after SESSION_IDLE_HOURS without use, always after SESSION_MAX_DAYS
    SESSION_IDLE_HOURS: Number(process.env.SESSION_IDLE_HOURS) || 12,
    SESSION_MAX_DAYS: Number(process.env.SESSION_MAX_DAYS) || 7,
    // true behind HTTPS (Fase 9): the browser then sends the cookie only over HTTPS
    COOKIE_SECURE: process.env.COOKIE_SECURE === 'true',
    // Behind a proxy (Caddy) every request comes from loopback: its X-Forwarded-For is the client's address, so
    // the login rate limit and the audit log use that. Only the proxy's address is trusted, never anyone else's.
    // TRUST_PROXY: loopback (default in production), false (default here), a number of hops, or an IP list.
    TRUST_PROXY: parseTrustProxy(process.env.TRUST_PROXY) ?? (process.env.NODE_ENV === 'production' ? 'loopback' : false),
    // Patient portal: Google login (OAuth client from Google Cloud Console) and its public address
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || '',
    PUBLIC_URL: (process.env.PUBLIC_URL || `http://localhost:${Number(process.env.PORT) || 3001}`).replace(/\/$/, ''),
    PORTAL_SESSION_DAYS: Number(process.env.PORTAL_SESSION_DAYS) || 30,
    // Time zone of the consultorio: "hoy" in the portal is this day, wherever the server runs
    APP_TZ: process.env.APP_TZ || 'America/Asuncion',
    // Web Push keys (.env; generated once, kept in KeePassXC). Without them the portal offers no reminders.
    VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY || '',
    VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY || '',
    VAPID_SUBJECT: process.env.VAPID_SUBJECT || '',
    // Correo de avisos (src/lib/mailer.js): Gmail con contraseña de aplicación. Sin SMTP_HOST no se envía nada.
    // MAIL_ALLOW_ONLY: direcciones separadas por coma; si tiene algo, no se escribe a nadie más (pruebas reales).
    SMTP_HOST: process.env.SMTP_HOST || '',
    SMTP_PORT: Number(process.env.SMTP_PORT) || 587,
    SMTP_USER: process.env.SMTP_USER || '',
    SMTP_PASS: process.env.SMTP_PASS || '',
    MAIL_FROM: process.env.MAIL_FROM || '',
    MAIL_ALLOW_ONLY: process.env.MAIL_ALLOW_ONLY || '',
    // Label photos: the key lives only in the server's .env, never in the repo or the installer
    // Maximum label extractions per consultorio per day (each one is paid)
    // OpenFoodFacts: free, no key. Only the barcode is sent. The identifying User-Agent is asked by OFF.
    OFF_API_URL: process.env.OFF_API_URL || 'https://world.openfoodfacts.org',
    OFF_USER_AGENT: 'NutriAye/1.0 (app de consultorio nutricional; uso local)'
};
