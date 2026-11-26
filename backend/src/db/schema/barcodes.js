// Barcode lookups in OpenFoodFacts: the barcode a food came from, and a cache of
// the answers (the product data is public, so the cache is not per consultorio).
function createBarcodeTables(db) {
    const ingredientCols = db.prepare('PRAGMA table_info(ingredients)').all().map(c => c.name);
    if (!ingredientCols.includes('barcode')) db.exec('ALTER TABLE ingredients ADD COLUMN barcode TEXT');

    db.exec(`
        CREATE INDEX IF NOT EXISTS idx_ingredients_barcode ON ingredients(org_id, barcode);

        CREATE TABLE IF NOT EXISTS barcode_cache (
            barcode TEXT PRIMARY KEY,
            fetched_at TEXT NOT NULL,
            status TEXT NOT NULL,          -- found | not_found
            payload_json TEXT              -- the product as OFF returned it (NULL when not found)
        );
    `);
}

module.exports = { createBarcodeTables };
