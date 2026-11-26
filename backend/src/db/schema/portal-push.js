// Patient portal, reminders (Web Push): the phones that accept them, the patient's times, and one row per
// reminder that is due. None of this goes to the backup: it belongs to one device and one domain.
const { MEAL_TYPES } = require('../../constants');

const oneOf = (values) => values.map(v => `'${v}'`).join(', ');

function createPortalPush(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS push_subscriptions (
            id TEXT PRIMARY KEY,
            access_id TEXT NOT NULL REFERENCES patient_portal_access(id) ON DELETE CASCADE,
            endpoint TEXT NOT NULL CHECK (length(endpoint) <= 1024),
            p256dh TEXT NOT NULL,
            auth TEXT NOT NULL,
            user_agent_hint TEXT CHECK (user_agent_hint IS NULL OR length(user_agent_hint) <= 80),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            revoked_at TEXT,
            revoked_reason TEXT
        );
        -- An endpoint belongs to one access at a time; revoked rows stay (nothing is deleted)
        CREATE UNIQUE INDEX IF NOT EXISTS idx_push_endpoint_active ON push_subscriptions(endpoint) WHERE revoked_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_push_subscriptions_access ON push_subscriptions(access_id);

        CREATE TABLE IF NOT EXISTS reminder_prefs (
            access_id TEXT PRIMARY KEY REFERENCES patient_portal_access(id) ON DELETE CASCADE,
            enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
            meal_times TEXT NOT NULL DEFAULT '{}',
            weigh_day INTEGER CHECK (weigh_day IS NULL OR weigh_day BETWEEN 0 AND 6),
            weigh_time TEXT,
            quiet_from TEXT NOT NULL DEFAULT '21:00',
            quiet_to TEXT NOT NULL DEFAULT '07:00',
            updated_at TEXT NOT NULL
        );

        -- One row per reminder: the unique key makes a second run of the scheduler add nothing
        CREATE TABLE IF NOT EXISTS push_deliveries (
            id TEXT PRIMARY KEY,
            subscription_id TEXT NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
            kind TEXT NOT NULL CHECK (kind IN ('meal', 'weigh')),
            local_date TEXT NOT NULL,
            slot TEXT NOT NULL CHECK (slot IN ('weigh', ${oneOf(MEAL_TYPES)})),
            due_at TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'expired', 'skipped')),
            attempts INTEGER NOT NULL DEFAULT 0,
            next_attempt_at TEXT NOT NULL,
            last_status_code INTEGER,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE (subscription_id, kind, local_date, slot)
        );
        CREATE INDEX IF NOT EXISTS idx_push_deliveries_due ON push_deliveries(status, next_attempt_at);
    `);
}

module.exports = { createPortalPush };
