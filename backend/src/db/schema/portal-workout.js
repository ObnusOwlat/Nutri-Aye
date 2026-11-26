// Patient portal, training (P1): a workout session of the day and the series the patient really did.
// The patient writes what she did (reps and kg, even if they differ from the plan); the plan does not change.
// When the session ends, each exercise with all its series done gets its exercise_check, as always: the file,
// the compliance and the 2D engine read the same as before. Nothing is deleted: an abandoned session keeps its sets.
// workout_sessions has org_id and a patient: the backup takes both (org: true + parent), as the other portal rows do.
// set_logs belong to a session (parent): restored with it.

function createWorkoutTables(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS workout_sessions (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL REFERENCES organizations(id),
            patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
            date TEXT NOT NULL,
            planner_id TEXT,
            started_at TEXT NOT NULL,
            finished_at TEXT,
            status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'finished', 'abandoned')),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        -- one active session per patient; a session of another day becomes 'abandoned' when a new one starts
        CREATE UNIQUE INDEX IF NOT EXISTS idx_workout_one_active ON workout_sessions(patient_id) WHERE status = 'active';
        CREATE INDEX IF NOT EXISTS idx_workout_sessions_patient ON workout_sessions(patient_id, date);

        CREATE TABLE IF NOT EXISTS set_logs (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL REFERENCES workout_sessions(id) ON DELETE CASCADE,
            patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
            item_id TEXT NOT NULL,
            ref_id TEXT,
            item_name TEXT NOT NULL DEFAULT '',
            set_index INTEGER NOT NULL CHECK (set_index BETWEEN 1 AND 20),
            target_reps INTEGER,
            target_kg REAL,
            target_minutes INTEGER,
            reps INTEGER CHECK (reps IS NULL OR reps BETWEEN 0 AND 200),
            weight_kg REAL CHECK (weight_kg IS NULL OR weight_kg BETWEEN 0 AND 500),
            minutes INTEGER,
            done_at TEXT,
            effort TEXT CHECK (effort IS NULL OR effort IN ('easy', 'ok', 'hard')),
            client_id TEXT NOT NULL UNIQUE,
            -- when the patient's app wrote it: a late repeat of an older write never overwrites a newer one
            client_at TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE (session_id, item_id, set_index)
        );
    `);
}

module.exports = { createWorkoutTables };
