// Schema only: publishing the approved selection is an explicit operator step.
function createRecipeCatalog(db) {
    db.exec(`ALTER TABLE recipes ADD COLUMN source_recipe_id TEXT;
        CREATE UNIQUE INDEX idx_recipe_catalog_source ON recipes(source_recipe_id)
        WHERE org_id IS NULL AND source_recipe_id IS NOT NULL;`);
}
module.exports = { createRecipeCatalog };
