// Clave del paciente: lo que entra por /portal-api. El largo y el resto de la clave se revisan en repos/portal-password.js
const { z } = require('./index');

const email = z.string().trim().toLowerCase().email().max(200);
const password = z.string().max(400);   // el tope real (200) lo da checkPassword; esto solo corta cuerpos absurdos

module.exports = {
    request: z.object({ email }).strict(),
    reset: z.object({ token: z.string().min(1).max(200), password }).strict(),
    login: z.object({ email: z.string().trim().max(200), password }).strict(),
    change: z.object({ password, current: password.optional() }).strict()
};
