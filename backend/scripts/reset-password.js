// Cambia la contraseña de un usuario desde la terminal de la computadora donde
// corre Nutri Aye. Es la única salida cuando quien olvidó la clave es el propio
// administrador: no hay correo y la ruta de reseteo de la app exige estar adentro.
// Poder abrir esta terminal y leer la base ES la prueba de identidad.
//
// Uso: node scripts/reset-password.js email@ejemplo.com "contraseña nueva"
const [email, password] = process.argv.slice(2);

// Los argumentos se revisan antes de abrir la base: un error de tipeo no tiene
// por qué disparar una migración.
if (!email || !password) {
    console.error('Uso: node scripts/reset-password.js email@ejemplo.com "contraseña nueva"');
    process.exit(1);
}

if (password.length < 8) {
    console.error('La contraseña tiene que tener al menos 8 caracteres.');
    process.exit(1);
}

const { migrate } = require('../src/db/migrations');
migrate();
const auth = require('../src/repos/auth');

// findUserByEmail solo devuelve cuentas activas, así que "no encontrado"
// también puede significar que la cuenta está desactivada.
const user = auth.findUserByEmail(email.toLowerCase());

if (!user) {
    console.error(`No se encontró una cuenta activa con el email "${email}".`);
    console.error('Puede ser que el email esté mal escrito o que la cuenta esté desactivada.');
    process.exit(1);
}

// mustChange queda en false a propósito: quien corre esto en la máquina es la
// persona dueña de la cuenta, no un administrador dándole una clave temporal.
auth.setPassword(user.id, password);
// La salida de emergencia también vuelve a prender la contraseña, por si alguien la había apagado
auth.setPasswordLogin(user.id, true);

console.log(`Listo. La contraseña de ${user.name} (${email}) quedó cambiada.`);
console.log('Ya podés entrar con ella en la app.');
