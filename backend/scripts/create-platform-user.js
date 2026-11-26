// Crea el PRIMER usuario de plataforma desde la terminal de la computadora donde corre Nutri Aye.
// La clave se pide sin mostrarla y no va en el historial del shell. Si ya existe personal de plataforma,
// los siguientes se agregan desde la app (POST /platform-api/staff), no acá.
// Uso: node scripts/create-platform-user.js email@ejemplo.com "Nombre"
const readline = require('readline');
const { migrate } = require('../src/db/migrations');
migrate();
const platform = require('../src/repos/platform-auth');
const { addStaff } = require('../src/repos/platform-staff');

const [email, name] = process.argv.slice(2);
if (!email || !name) {
    console.error('Uso: node scripts/create-platform-user.js email@ejemplo.com "Nombre"');
    process.exit(1);
}
if (!process.stdin.isTTY) {
    console.error('Correrlo desde una terminal interactiva: la clave no se acepta por argumento.');
    process.exit(1);
}
if (platform.hasPlatformUsers()) {
    console.error('Ya hay personal de plataforma. Los siguientes se agregan desde la app.');
    process.exit(1);
}

// Reads a line without echoing it
function askHidden(question) {
    return new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
        rl._writeToOutput = (text) => { if (text.includes(question)) rl.output.write(text); };
        rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
    });
}

(async () => {
    const password = await askHidden('Clave (mín. 8): ');
    const again = await askHidden('Repetí la clave: ');
    if (password.length < 8) { console.error('La clave tiene que tener al menos 8 caracteres.'); process.exit(1); }
    if (password !== again) { console.error('Las claves no coinciden.'); process.exit(1); }
    try {
        addStaff({ email, name, password }, null);
        console.log(`Listo: ${email} es personal de plataforma.`);
    } catch (err) {
        console.error(err.message);
        process.exit(1);
    }
})();
