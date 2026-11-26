// Migración 37: evaluaciones nutricionales guardadas. Cada fila es una foto completa de lo que la nutricionista vio y
// eligió: entrada, resultados de todas las ecuaciones (precisión completa), la ecuación elegida con su versión y fuente.
// Una fórmula corregida más adelante no reescribe una evaluación pasada. Nada se borra: desactivar = deactivated_at.
// org_id y patient_id: el respaldo toma ambos (org: true + parent), como las otras filas clínicas del paciente.
function createPatientEvaluations(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS patient_evaluations (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL REFERENCES organizations(id),
            patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
            evaluation_date TEXT NOT NULL,
            engine_version TEXT NOT NULL,
            input_json TEXT NOT NULL,
            results_json TEXT NOT NULL,
            selected_equation_id TEXT NOT NULL,
            selected_equation_version TEXT NOT NULL,
            selected_source_json TEXT NOT NULL,
            target_kcal REAL NOT NULL,
            confirmed_by TEXT REFERENCES users(id),
            confirmed_at TEXT NOT NULL,
            created_by TEXT REFERENCES users(id),
            created_at TEXT NOT NULL,
            deactivated_at TEXT,
            deactivated_by TEXT REFERENCES users(id)
        );
        CREATE INDEX IF NOT EXISTS idx_patient_evaluations_patient
            ON patient_evaluations(patient_id, deactivated_at, evaluation_date DESC);
    `);
}

module.exports = { createPatientEvaluations };
