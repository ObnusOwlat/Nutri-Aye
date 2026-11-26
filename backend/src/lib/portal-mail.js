// Correos del portal del paciente. Solo avisos: sin consultorio, sin nombre y SIN datos clínicos (ver lib/mailer.js).
// El mismo texto sirve para la primera clave y para cambiarla: el correo no dice si ya había una.
const { PUBLIC_URL } = require('../config');

const linkMail = (token) => ({
    subject: 'Tu clave de Nutri Aye',
    text: `Pediste crear o cambiar tu clave de Nutri Aye.\n\nEntrá a este enlace y elegí tu clave:\n${PUBLIC_URL}/portal/#clave=${token}\n\n` +
        'El enlace vence en 30 minutos y sirve una sola vez.\nSi no fuiste vos, ignorá este mensaje: tu cuenta sigue igual.'
});

const changedMail = () => ({
    subject: 'Se cambió la clave de tu cuenta de Nutri Aye',
    text: 'Se creó o se cambió la clave de tu cuenta de Nutri Aye.\n\n' +
        'Si no fuiste vos, pedí un enlace nuevo para cambiarla (desde "Olvidé mi clave" en el portal) y avisale a tu nutricionista.'
});

module.exports = { linkMail, changedMail };
