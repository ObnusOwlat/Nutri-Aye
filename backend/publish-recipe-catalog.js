// Usage: DB_PATH=/path/to/copy.sqlite node publish-recipe-catalog.js --manifest data/recipe-catalog-2026-11-02.json [--apply]
// Default is validation/dry run. Schema 33 must already be installed; this script never migrates or starts the app.
const fs = require('fs');
const Database = require('better-sqlite3');
const { publishRecipeCatalog } = require('./src/lib/publish-recipe-catalog');
const args = process.argv.slice(2);
const manifestAt = args.indexOf('--manifest');
if (!process.env.DB_PATH || manifestAt < 0 || !args[manifestAt + 1]
    || args.some((arg, i) => !['--manifest', '--apply'].includes(arg) && i !== manifestAt + 1)) {
    console.error('Usá DB_PATH explícito y --manifest ARCHIVO; --apply publica, sin él solo se valida.');
    process.exitCode = 1;
} else {
    let db;
    try {
        const apply = args.includes('--apply');
        db = new Database(process.env.DB_PATH, { readonly: !apply, fileMustExist: true });
        db.pragma('foreign_keys = ON');
        const manifest = JSON.parse(fs.readFileSync(args[manifestAt + 1], 'utf8'));
        console.log(JSON.stringify(publishRecipeCatalog(db, manifest, { apply })));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    } finally { db?.close(); }
}
