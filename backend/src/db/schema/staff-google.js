// Staff login with Google (migration 29). google_sub links a user to one Google account (the id that Google
// keeps for good, not the email). password_login: 1 = the user may also enter with the password; 0 = Google only.
// The password hash stays either way: turning the password off is reversible.

function addStaffGoogle(db) {
    db.exec(`
        ALTER TABLE users ADD COLUMN google_sub TEXT;
        ALTER TABLE users ADD COLUMN password_login INTEGER NOT NULL DEFAULT 1 CHECK (password_login IN (0, 1));
        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL;
    `);
}

module.exports = { addStaffGoogle };
