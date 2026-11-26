// Migración 32: el profesional decide por paciente si el portal muestra las calorías de las recetas.
// Visible por defecto (1), así no cambia nada de lo que ya ven los pacientes.
function addPatientCaloriesFlag(db) {
    const columns = db.prepare('PRAGMA table_info(patients)').all().map(c => c.name);
    if (!columns.includes('show_calories')) {
        db.exec('ALTER TABLE patients ADD COLUMN show_calories INTEGER NOT NULL DEFAULT 1');
    }
}

module.exports = { addPatientCaloriesFlag };
