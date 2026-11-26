// Patient portal: exercise_checks gets the pattern of the meal marks: the name of the item as it
// was ticked (so the history reads the same after the plan changes), created_at and updated_at.
// SQLite cannot add NOT NULL columns without a default to a table with rows, so the table is rebuilt.

function rebuildExerciseChecks(db) {
    db.exec(`
        CREATE TABLE exercise_checks_next (
            id TEXT PRIMARY KEY,
            patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
            date TEXT NOT NULL,
            item_id TEXT NOT NULL,
            item_name TEXT NOT NULL DEFAULT '',
            done_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE (patient_id, date, item_id)
        );
        INSERT INTO exercise_checks_next (id, patient_id, date, item_id, item_name, done_at, created_at, updated_at)
            SELECT id, patient_id, date, item_id, '', done_at,
                   COALESCE(done_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), COALESCE(done_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            FROM exercise_checks;
        DROP TABLE exercise_checks;
        ALTER TABLE exercise_checks_next RENAME TO exercise_checks;
    `);
}

module.exports = { rebuildExerciseChecks };
