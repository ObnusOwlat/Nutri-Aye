// Patient portal, progression (2D): the patient's effort answer on each exercise, and the suggestions the
// app proposes. The app suggests; the nutricionista applies, edits or dismisses. Nothing is deleted.
// progression_suggestions has org_id and a patient: the backup takes both (org: true + parent), as portal rows do.

function addProgression(db) {
    db.exec(`
        ALTER TABLE exercise_checks ADD COLUMN effort TEXT CHECK (effort IN ('easy', 'ok', 'hard'));

        CREATE TABLE IF NOT EXISTS progression_suggestions (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL REFERENCES organizations(id),
            patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
            ref_id TEXT NOT NULL,
            item_name TEXT NOT NULL DEFAULT '',
            action TEXT NOT NULL CHECK (action IN ('increase', 'decrease', 'review', 'maintain')),
            from_json TEXT NOT NULL,
            to_json TEXT NOT NULL,
            reason TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'edited', 'dismissed', 'superseded')),
            decided_by TEXT REFERENCES users(id),
            decided_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_progression_patient ON progression_suggestions(patient_id, status);
    `);
}

module.exports = { addProgression };
