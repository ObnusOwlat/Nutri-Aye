// Migration 36 (3c): up to four weeks per patient, the cycle that picks the week of each day, and the versions kept
// when a week's content is replaced by a copy. Existing planners become week 1. Nothing is deleted.

function addPlannerWeeks(db) {
    const columns = db.prepare('PRAGMA table_info(week_planner)').all().map(c => c.name);
    if (!columns.includes('week_number')) {
        db.exec('ALTER TABLE week_planner ADD COLUMN week_number INTEGER NOT NULL DEFAULT 1 CHECK (week_number BETWEEN 1 AND 4)');
    }
    // Not unique: a patient saved before this migration may have two active planners. The newest active one of a number is the week
    db.exec(`
        CREATE INDEX IF NOT EXISTS idx_week_planner_patient_week ON week_planner(patient_id, week_number);

        CREATE TABLE IF NOT EXISTS patient_cycles (
            patient_id TEXT PRIMARY KEY REFERENCES patients(id) ON DELETE CASCADE,
            weeks INTEGER NOT NULL DEFAULT 1 CHECK (weeks BETWEEN 1 AND 4),
            start_date TEXT,
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS week_versions (
            id TEXT PRIMARY KEY,
            planner_id TEXT NOT NULL REFERENCES week_planner(id) ON DELETE CASCADE,
            week_number INTEGER NOT NULL,
            saved_at TEXT NOT NULL,
            saved_by TEXT,
            reason TEXT NOT NULL,
            snapshot TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_week_versions_planner ON week_versions(planner_id);
    `);
}

module.exports = { addPlannerWeeks };
