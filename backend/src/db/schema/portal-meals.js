// Patient portal: the meals the patient marks as followed, skipped or "other" (with a short note).
// Pattern shared with exercise_checks: one row per patient, day and item; unmarking sets the
// state to NULL and keeps the row; created_at/updated_at; the value is checked by the database.
// recipe_id keeps the recipe that was marked, so the history does not change when the plan does.
const { MEAL_TYPES } = require('../../constants');

const oneOf = (values) => values.map(v => `'${v}'`).join(', ');

function createMealChecks(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS meal_checks (
            id TEXT PRIMARY KEY,
            patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
            date TEXT NOT NULL,
            meal_type TEXT NOT NULL CHECK (meal_type IN (${oneOf(MEAL_TYPES)})),
            status TEXT CHECK (status IN ('followed', 'skipped', 'other')),
            note TEXT CHECK (note IS NULL OR (status = 'other' AND length(note) <= 140)),
            recipe_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE (patient_id, date, meal_type)
        );
    `);
}

module.exports = { createMealChecks };
