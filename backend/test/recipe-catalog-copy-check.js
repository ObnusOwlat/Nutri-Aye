// Checks schema 33 and explicit publication on a recipe-only projection of a SQLite backup.
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { createRecipeCatalog } = require('../src/db/schema/recipe-catalog');
const { publishRecipeCatalog } = require('../src/lib/publish-recipe-catalog');
const manifest = require('../data/recipe-catalog-2026-11-02.json');
const db = new Database(process.argv[2], { fileMustExist: true });
try {
    const before = db.prepare('SELECT * FROM recipes ORDER BY id').all();
    const foods = db.prepare('SELECT COUNT(*) AS n FROM ingredients').get().n;
    db.transaction(() => createRecipeCatalog(db))();
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM recipes').get().n, before.length);
    assert.deepEqual(db.prepare('SELECT * FROM recipes ORDER BY id').all().map(({ source_recipe_id, ...row }) => row), before);
    const source = path.resolve(process.argv[3]);
    const approved = JSON.parse(fs.readFileSync(path.join(source, 'recipes.json')));
    const approvedLines = JSON.parse(fs.readFileSync(path.join(source, 'recipe_ingredients.json')));
    const approvedFoods = JSON.parse(fs.readFileSync(path.join(source, 'ingredients.json')));
    assert.equal(approved.length, 197);
    assert.deepEqual(approved.map(r => r.id).sort(), [...manifest.recipeIds].sort());
    assert.throws(() => publishRecipeCatalog(db, manifest), /Falta receta aprobada/);
    const missing = approved.filter(r => !db.prepare('SELECT 1 FROM recipes WHERE id = ?').get(r.id));
    // Supplement ONLY the two missing approved source recipes in this isolated projection; never touch the original.
    assert.equal(missing.length, 2);
    const insert = (table, row) => {
        const keys = Object.keys(row);
        db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map(k => row[k]));
    };
    for (const food of approvedFoods) if (!db.prepare('SELECT 1 FROM ingredients WHERE id = ?').get(food.id)) insert('ingredients', food);
    for (const recipe of missing) {
        insert('recipes', recipe);
        for (const line of approvedLines.filter(l => l.recipe_id === recipe.id)) insert('recipe_ingredients', line);
    }
    db.pragma('foreign_keys = ON');
    const originals = db.prepare('SELECT * FROM recipes ORDER BY id').all();
    const originalLines = db.prepare('SELECT * FROM recipe_ingredients ORDER BY id').all();
    const dry = publishRecipeCatalog(db, manifest);
    assert.equal(dry.created, 197);
    const result = publishRecipeCatalog(db, manifest, { apply: true });
    assert.equal(result.created, 197);
    assert.equal(publishRecipeCatalog(db, manifest, { apply: true }).created, 0);
    assert.deepEqual(db.prepare('SELECT * FROM recipes WHERE org_id IS NOT NULL ORDER BY id').all(), originals);
    assert.deepEqual(db.prepare('SELECT * FROM recipe_ingredients WHERE recipe_id IN (SELECT id FROM recipes WHERE org_id IS NOT NULL) ORDER BY id').all(), originalLines);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ingredients').get().n, foods);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    console.log(JSON.stringify({ frozenRecipes: before.length, schema33DoesNotSeed: true, addedApprovedSources: missing.length,
        selected: result.selected, published: result.created, originalRecipesUnchanged: originals.length,
        originalLinesUnchanged: originalLines.length, foodsUnchanged: foods, totalRecipes: originals.length + result.created,
        integrity: 'ok', foreignKeys: 'ok', repeatedPublicationCreates: 0, patientTables: 0 }));
} finally { db.close(); }
