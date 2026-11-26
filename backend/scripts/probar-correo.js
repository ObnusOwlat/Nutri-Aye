// Envía UN correo de prueba con la configuración de .env (SMTP_*, MAIL_FROM, MAIL_ALLOW_ONLY).
// Uso: node --env-file-if-exists=.env scripts/probar-correo.js --to direccion@ejemplo.com
const i = process.argv.indexOf('--to');
const to = i > 0 ? process.argv[i + 1] : '';
if (!to || to.startsWith('--')) {
    console.error('Uso: node --env-file-if-exists=.env scripts/probar-correo.js --to direccion@ejemplo.com');
    process.exit(1);
}

const { mailer } = require('../src/lib/mailer');
mailer.send({
    to,
    subject: 'Prueba de correo de Nutri Aye',
    text: 'Este es un correo de prueba. Si lo recibiste, el envío está bien configurado.'
}).then(r => {
    if (r.ok) { console.log('Enviado.'); return; }
    console.error(`No se envió: ${r.reason}${r.error ? ` (${r.error})` : ''}`);
    process.exit(1);
});
