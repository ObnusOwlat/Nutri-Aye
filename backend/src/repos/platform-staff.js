// Alta de personal de plataforma. Si el correo ya tiene cuenta (por ejemplo la de consultorio de Ariel),
// se usa esa cuenta y se pide su clave: no se cambia la clave de nadie desde acá.
const auth = require('../repos/auth');
const platform = require('./platform-auth');

// Returns the user id. Throws Error when the password does not match an existing account, or when it is already platform staff.
function addStaff({ email, name, password }, createdBy = null) {
    const cleanEmail = email.trim().toLowerCase();
    let user = auth.findUserByEmail(cleanEmail);
    if (user) {
        if (!auth.checkCredentials(cleanEmail, password)) throw new Error('La clave no coincide con la cuenta que ya existe con ese correo');
    } else {
        user = auth.createUser({ email: cleanEmail, name: name.trim(), password });
    }
    if (platform.isPlatformUser(user.id)) throw new Error('Esa cuenta ya es personal de plataforma');
    platform.addPlatformUser(user.id, createdBy);
    return user.id;
}

module.exports = { addStaff };
