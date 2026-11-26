// Anamnesis (historia clínica): one row per patient with the form's own answers.
// Allergies, conditions, medication and physical activity are NOT copied here: they
// stay where the planner reads them (patient_conditions, patients.physical_activity).
// Idempotent: safe to run on a database that already has them.
function createAnamnesisTables(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS patient_anamnesis (
            patient_id TEXT PRIMARY KEY REFERENCES patients(id) ON DELETE CASCADE,
            data TEXT NOT NULL DEFAULT '{}',
            created_by TEXT,
            updated_by TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
    `);
    // The date of diagnosis of a condition ("Fecha de diagnóstico" of the Word form)
    const columns = db.prepare('PRAGMA table_info(patient_conditions)').all().map(c => c.name);
    if (!columns.includes('diagnosed_at')) db.exec('ALTER TABLE patient_conditions ADD COLUMN diagnosed_at TEXT');
}

module.exports = { createAnamnesisTables };
