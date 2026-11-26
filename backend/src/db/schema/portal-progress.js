// Patient portal, progress: the weight and waist the patient writes (source 'portal' in patient_metrics,
// next to the consultorio's own measurements), and the water of the day.
// Water is idempotent: each tap has an id from the browser, and a repeated id changes nothing.

function createPortalProgress(db) {
    db.exec(`
        -- Only one portal measurement per patient and day; consultorio rows are never replaced by it
        ALTER TABLE patient_metrics ADD COLUMN source TEXT NOT NULL DEFAULT 'consultorio'
            CHECK (source IN ('consultorio', 'portal'));
        CREATE UNIQUE INDEX IF NOT EXISTS idx_patient_metrics_portal_day
            ON patient_metrics(patient_id, date) WHERE source = 'portal' AND deactivated_at IS NULL;

        CREATE TABLE IF NOT EXISTS water_logs (
            id TEXT PRIMARY KEY,
            patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
            date TEXT NOT NULL,
            ml INTEGER NOT NULL DEFAULT 0 CHECK (ml >= 0 AND ml <= 10000),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE (patient_id, date)
        );

        -- One row per tap: id = patient + the browser's id. The change applied to the day is kept.
        CREATE TABLE IF NOT EXISTS water_entries (
            id TEXT PRIMARY KEY,
            patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
            date TEXT NOT NULL,
            applied_ml INTEGER NOT NULL,
            created_at TEXT NOT NULL
        );
    `);
}

module.exports = { createPortalProgress };
