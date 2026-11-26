// Patient portal: which patients can enter (one Google account each), their
// portal sessions (separate from the staff sessions) and the exercises they tick

function createPortalTables(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS patient_portal_access (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL REFERENCES organizations(id),
            patient_id TEXT NOT NULL UNIQUE REFERENCES patients(id) ON DELETE CASCADE,
            google_email TEXT NOT NULL COLLATE NOCASE,
            google_sub TEXT,
            enabled_at TEXT NOT NULL DEFAULT (datetime('now')),
            enabled_by TEXT REFERENCES users(id),
            last_login_at TEXT,
            deactivated_at TEXT,
            deactivated_by TEXT REFERENCES users(id)
        );

        -- One active access per Google email and consultorio: the login has to name one patient
        CREATE UNIQUE INDEX IF NOT EXISTS idx_portal_access_email_active
            ON patient_portal_access(org_id, google_email) WHERE deactivated_at IS NULL;

        CREATE TABLE IF NOT EXISTS portal_sessions (
            id TEXT PRIMARY KEY,
            token_hash TEXT NOT NULL UNIQUE,
            access_id TEXT NOT NULL REFERENCES patient_portal_access(id) ON DELETE CASCADE,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
            expires_at TEXT NOT NULL,
            revoked_at TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_portal_sessions_access ON portal_sessions(access_id);

        -- item_id is the id of the exercise inside week_planner.activity_plan for that day.
        -- done_at NULL means unticked: the row stays, nothing is deleted
        CREATE TABLE IF NOT EXISTS exercise_checks (
            id TEXT PRIMARY KEY,
            patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
            date TEXT NOT NULL,
            item_id TEXT NOT NULL,
            done_at TEXT,
            UNIQUE (patient_id, date, item_id)
        );
    `);
}

module.exports = { createPortalTables };
