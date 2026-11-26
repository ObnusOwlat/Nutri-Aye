// Migración 35: clave opcional del paciente, por acceso (una fila por paciente y consultorio), y los enlaces
// de un solo uso para fijarla. Solo agrega: el código anterior ignora las columnas y la tabla.
// password_hash NUNCA sale por el respaldo del consultorio (backup/tables.js, SECRET_COLUMNS).
function addPortalPassword(db) {
    db.exec(`
        ALTER TABLE patient_portal_access ADD COLUMN password_hash TEXT;
        ALTER TABLE patient_portal_access ADD COLUMN password_set_at TEXT;

        -- Del enlace del correo se guarda solo el hash. email = el correo del acceso al que se pidió.
        CREATE TABLE IF NOT EXISTS portal_password_tokens (
            id TEXT PRIMARY KEY,
            token_hash TEXT NOT NULL UNIQUE,
            email TEXT NOT NULL COLLATE NOCASE,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            used_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_portal_tokens_email ON portal_password_tokens(email);
    `);
}

module.exports = { addPortalPassword };
