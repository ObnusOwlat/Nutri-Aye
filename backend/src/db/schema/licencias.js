// Licencias y suscripciones (migration 31). Contract: ~/.claude/plans/licencias-contrato.md.
// Nothing is deleted: plans are deactivated, payments are voided, accesses are paused.
// A consultorio with no row in org_subscriptions has no limit (state 'unlimited').

function createLicenciasTables(db) {
    db.exec(`
        -- Platform staff (Ariel). Separate from memberships: they belong to no consultorio.
        CREATE TABLE IF NOT EXISTS platform_users (
            user_id TEXT PRIMARY KEY REFERENCES users(id),
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            created_by TEXT,
            deactivated_at TEXT
        );

        -- Own cookie and sessions, so a consultorio session never reaches /platform-api
        CREATE TABLE IF NOT EXISTS platform_sessions (
            id TEXT PRIMARY KEY,
            token_hash TEXT NOT NULL UNIQUE,
            user_id TEXT NOT NULL REFERENCES users(id),
            ip TEXT,
            user_agent TEXT,
            created_at TEXT NOT NULL,
            last_seen_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            revoked_at TEXT
        );

        CREATE TABLE IF NOT EXISTS platform_plans (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            patient_seats INTEGER NOT NULL,
            price INTEGER NOT NULL,
            currency TEXT NOT NULL DEFAULT 'PYG',
            period_months INTEGER NOT NULL DEFAULT 1,
            active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            deactivated_at TEXT
        );

        CREATE TABLE IF NOT EXISTS org_subscriptions (
            org_id TEXT PRIMARY KEY REFERENCES organizations(id),
            plan_id TEXT REFERENCES platform_plans(id),
            seats INTEGER,
            price INTEGER,
            currency TEXT NOT NULL DEFAULT 'PYG',
            status TEXT NOT NULL CHECK (status IN ('trial', 'active', 'grace', 'suspended')),
            trial_ends_at TEXT,
            current_period_end TEXT,
            grace_until TEXT,
            contact_email TEXT,
            contact_phone TEXT,
            pending_seats INTEGER,
            pending_from TEXT,
            pending_notified_at TEXT,
            notes TEXT,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_by TEXT
        );

        CREATE TABLE IF NOT EXISTS platform_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_by TEXT
        );

        CREATE TABLE IF NOT EXISTS subscription_payments (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL REFERENCES organizations(id),
            amount INTEGER NOT NULL,
            currency TEXT NOT NULL,
            method TEXT NOT NULL,
            reference TEXT,
            invoice_number TEXT,
            period_from TEXT NOT NULL,
            period_to TEXT NOT NULL,
            paid_at TEXT NOT NULL,
            recorded_by TEXT NOT NULL,
            voided_at TEXT,
            voided_by TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_subscription_payments_org ON subscription_payments(org_id);
    `);

    // Pause columns on the portal access (cannot be IF NOT EXISTS in SQLite: the migration runs once)
    db.exec(`
        ALTER TABLE patient_portal_access ADD COLUMN paused_at TEXT;
        ALTER TABLE patient_portal_access ADD COLUMN paused_reason TEXT CHECK (paused_reason IN ('quota', 'manual'));
        ALTER TABLE patient_portal_access ADD COLUMN paused_by TEXT;
    `);

    // Defaults are EXAMPLE values until Ariel sets them from the platform screen
    const insert = db.prepare('INSERT OR IGNORE INTO platform_settings (key, value) VALUES (?, ?)');
    for (const [key, value] of [
        ['grace_days', '7'], ['trial_days', '14'], ['trial_seats', '3'], ['warn_days_before_end', '7'],
        ['downgrade_notice_days', '7'], ['default_currency', 'PYG'], ['payment_methods', '["transferencia","efectivo"]']
    ]) insert.run(key, value);
}

module.exports = { createLicenciasTables };
