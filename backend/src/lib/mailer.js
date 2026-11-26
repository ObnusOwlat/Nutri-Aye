// Envío de correo de avisos por SMTP (Gmail con contraseña de aplicación, smtp.gmail.com:587).
//
// REGLA: los correos son solo avisos y NUNCA llevan datos clínicos (ni diagnósticos, ni medidas, ni planes,
// ni resultados). Un correo puede reenviarse, quedar en otro servidor o leerse en un celular ajeno.
//
// - Sin SMTP_HOST/USER/PASS/MAIL_FROM no envía: lo informa y la app arranca igual.
// - MAIL_ALLOW_ONLY: si tiene direcciones, cualquier otro destinatario se rechaza (para las pruebas reales).
// - Exige TLS (STARTTLS) y corta por tiempo de espera. Un fallo se devuelve, nunca se lanza.
// - Ni la clave, ni el asunto, ni el cuerpo, ni las direcciones van al log.
const nodemailer = require('nodemailer');

const normalizar = d => String(d || '').trim().toLowerCase();
const direcciones = to => (Array.isArray(to) ? to : String(to || '').split(','))
    .map(d => normalizar(d.match(/<([^>]+)>/)?.[1] || d)).filter(Boolean);

const valida = d => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(d);

// opts (solo pruebas): logger, tlsOptions, timeoutMs
function createMailer(cfg, opts = {}) {
    const logger = opts.logger || require('./logger').logger;
    const timeoutMs = opts.timeoutMs || 10000;
    const configured = Boolean(cfg.SMTP_HOST && cfg.SMTP_USER && cfg.SMTP_PASS && cfg.MAIL_FROM);
    // Variable cargada = restricción activa. Si no da ninguna dirección válida, se rechaza todo (nunca "sin límite")
    const restringido = String(cfg.MAIL_ALLOW_ONLY || '').trim() !== '';
    const allowed = direcciones(cfg.MAIL_ALLOW_ONLY).filter(valida);
    let transport = null;

    if (!configured) logger.warn('Correo sin configurar (SMTP_*): no se enviarán avisos por correo');

    const getTransport = () => transport ||= nodemailer.createTransport({
        host: cfg.SMTP_HOST,
        port: Number(cfg.SMTP_PORT) || 587,
        secure: Number(cfg.SMTP_PORT) === 465,   // 465 = TLS directo; el resto, STARTTLS obligatorio
        requireTLS: true,
        auth: { user: cfg.SMTP_USER, pass: cfg.SMTP_PASS },
        connectionTimeout: timeoutMs, greetingTimeout: timeoutMs, socketTimeout: timeoutMs,
        tls: { minVersion: 'TLSv1.2', ...opts.tlsOptions }
    });

    async function send({ to, subject, text, html }) {
        if (!configured) return { ok: false, reason: 'no_configurado' };
        const para = direcciones(to);
        if (!para.length) return { ok: false, reason: 'sin_destinatario' };
        if (restringido && para.some(d => !allowed.includes(d))) {
            logger.warn('Correo rechazado: destinatario fuera de MAIL_ALLOW_ONLY');
            return { ok: false, reason: 'destinatario_no_permitido' };
        }
        try {
            await getTransport().sendMail({ from: cfg.MAIL_FROM, to: para.join(', '), subject, text, html });
            logger.info('Correo enviado');
            return { ok: true };
        } catch (err) {
            // Solo el código y la clase del error: el mensaje del servidor puede repetir direcciones o texto
            logger.error({ code: err.code, responseCode: err.responseCode }, 'No se pudo enviar el correo');
            return { ok: false, reason: 'fallo_envio', error: err.code || err.name || 'ERROR' };
        }
    }

    return { configured, send };
}

let porDefecto = null;
// Instancia con la configuración del entorno, creada la primera vez que se usa
const mailer = {
    get configured() { return (porDefecto ||= createMailer(require('../config'))).configured; },
    send: msg => (porDefecto ||= createMailer(require('../config'))).send(msg)
};

// Solo pruebas: reemplaza la instancia del entorno por una falsa ({ configured, send })
const setForTests = (instance) => { porDefecto = instance; };

module.exports = { createMailer, mailer, setForTests };
