// Label photos: the package data an ingredient can carry (brand, declared serving,
// ingredient list, density for liquids) and the queue of photos sent to the
// vision model. Nothing is deleted: applied scans keep their row, without the photo.
function createLabelScanTables(db) {
    const ingredientCols = db.prepare('PRAGMA table_info(ingredients)').all().map(c => c.name);
    const addIngredientCol = (name, def) => {
        if (!ingredientCols.includes(name)) db.exec(`ALTER TABLE ingredients ADD COLUMN ${name} ${def}`);
    };
    addIngredientCol('brand', 'TEXT');
    addIngredientCol('serving_amount', 'REAL');       // declared portion, as printed on the label
    addIngredientCol('serving_unit', 'TEXT');         // 'g' | 'mL'
    addIngredientCol('ingredients_text', 'TEXT');
    addIngredientCol('density_g_per_ml', 'REAL');     // only for mL portions; the nutrients stay per 100 g

    db.exec(`
        CREATE TABLE IF NOT EXISTS label_scans (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL REFERENCES organizations(id),
            created_by TEXT,
            created_at TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',   -- pending | extracted | failed | applied
            photo_b64 TEXT,                           -- NULL once applied
            extracted_json TEXT,
            warnings_json TEXT,
            ingredient_id TEXT,
            error TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_label_scans_org_status ON label_scans(org_id, status);

        -- One row per request that left for the vision model: the daily cap counts these
        CREATE TABLE IF NOT EXISTS label_scan_calls (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL REFERENCES organizations(id),
            scan_id TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_label_scan_calls_org_day ON label_scan_calls(org_id, created_at);
    `);
}

module.exports = { createLabelScanTables };
