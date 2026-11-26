// Backup of one consultorio: raw rows, lossless round trip. Import is an
// upsert inside one transaction; disposable detail lines of restored parents
// are replaced as in their editors. Rows of other
// consultorios can be neither changed nor referenced.
const { db } = require('../db/connection');
const { TABLES, BY_NAME, REFERENCES, withoutSecrets, exportSql, ownerOf } = require('./tables');
const { badRequest, nowIso } = require('../lib/http');

const { appendCatalogDependencies, restoreRecipeCopies, restorePortion, catalogRow } = require('./recipe-catalog');

const { replaceDetails } = require('./restore-lines');
const { ACCESS_STATE, seatHoldersNow, holdSeats } = require('./restore-seats');
const mealItems = require('../repos/meal-items');

const FORMAT = 'nutri-aye-backup';
const VERSION = 7;
const READABLE_VERSIONS = [4, 5, 6, 7]; // 4: before consultorios; 6: catalog dependencies with private fallback; 7: meal lists

function exportBackup(ctx) {
    const tables = {};
    for (const { name } of TABLES) {
        tables[name] = ['nutrients', 'ingredient_nutrients'].includes(name) ? [] : db.prepare(exportSql(name)).all({ orgId: ctx.orgId });
    }
    appendCatalogDependencies(tables);
    const foods = JSON.stringify(tables.ingredients.map(row => row.id));
    tables.ingredient_nutrients = db.prepare('SELECT * FROM ingredient_nutrients WHERE ingredient_id IN (SELECT value FROM json_each(?))').all(foods);
    const nutrients = JSON.stringify([...new Set(tables.ingredient_nutrients.map(row => row.nutrient_id))]);
    tables.nutrients = db.prepare('SELECT * FROM nutrients WHERE id IN (SELECT value FROM json_each(?))').all(nutrients);
    return { format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(), tables };
}

const columnsOf = (table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));

// Structure only (before touching the database); empty = OK
function checkBackup(backup) {
    const problems = [];
    if (backup?.format !== FORMAT) return ['No es un archivo de respaldo de Nutri Aye'];
    if (!READABLE_VERSIONS.includes(backup.version)) return [`Versión de respaldo no soportada: ${backup.version}`];
    if (!backup.tables || typeof backup.tables !== 'object') return ['El respaldo no tiene tablas'];

    for (const name of Object.keys(backup.tables)) {
        if (problems.length >= 20) break;   // unknown tables and non-lists count too (R90-03)
        const rows = backup.tables[name];
        if (!BY_NAME[name]) { problems.push(`Tabla desconocida: ${name}`); continue; }
        if (!Array.isArray(rows)) { problems.push(`${name}: debe ser una lista`); continue; }
        const columns = columnsOf(name);
        // Stops at the first 20 problems: a table of a million bad rows must not build a million messages
        for (let i = 0; i < rows.length && problems.length < 20; i++) {
            const row = rows[i];
            if (!row || typeof row !== 'object' || Array.isArray(row)) { problems.push(`${name}[${i}]: fila inválida`); continue; }
            if (BY_NAME[name].key) {
                if (BY_NAME[name].key.some(k => row[k] == null || row[k] === '')) problems.push(`${name}[${i}]: clave incompleta`);
            } else if (!(typeof row.id === 'string' && row.id) && !(name === 'ingredient_portions' && Number.isSafeInteger(row.id) && row.id > 0)) problems.push(`${name}[${i}]: falta el id`);
            const unknown = Object.keys(row).filter(c => !columns.has(c));
            if (unknown.length) problems.push(`${name}[${i}]: columnas desconocidas ${unknown.join(', ')}`);
            const nested = Object.entries(row).filter(([, v]) => v !== null && typeof v === 'object');
            if (nested.length) problems.push(`${name}[${i}]: valores inválidos en ${nested.map(([c]) => c).join(', ')}`);
        }
        if (problems.length >= 20) break;
    }
    return problems.slice(0, 20);
}

// Backups from before migration 24 have exercise checks without the dates the table requires now
function withDefaults(name, row) {
    if (name !== 'exercise_checks') return row;
    const when = row.done_at || nowIso();
    return { item_name: '', created_at: when, updated_at: when, ...row, item_name: row.item_name ?? '', created_at: row.created_at ?? when, updated_at: row.updated_at ?? when };
}

// Tables unique by a natural key besides id: one mark per patient and day (and item or meal)
const NATURAL_KEYS = {
    meal_checks: ['patient_id', 'date', 'meal_type'],
    exercise_checks: ['patient_id', 'date', 'item_id'],
    water_logs: ['patient_id', 'date']
};

// { keys, extra } of the natural key of this row, or null. Portal measurements are unique per day only
// among the portal's own rows (the partial index); consultorio rows have no natural key.
function naturalKeyOf(name, row) {
    if (name === 'patient_metrics') {
        if (row.source !== 'portal' || row.deactivated_at) return null;
        return { keys: ['patient_id', 'date'], extra: "AND source = 'portal' AND deactivated_at IS NULL" };
    }
    return NATURAL_KEYS[name] ? { keys: NATURAL_KEYS[name], extra: '' } : null;
}

// A row of the backup with the same natural key as one already here takes its place (the backup wins)
const naturalTaken = (name, row) => {
    const nk = naturalKeyOf(name, row);
    if (!nk) return false;
    return !!db.prepare(`SELECT 1 FROM ${name} WHERE ${nk.keys.map(k => `${k} = @${k}`).join(' AND ')} AND id <> @id ${nk.extra}`).get(row);
};

// Columns that name a user. A backup from another installation may name a user this one does not have:
// the reference is dropped (null) instead of failing the whole import on a foreign key.
const USER_COLUMNS = ['enabled_by', 'deactivated_by', 'decided_by', 'updated_by', 'created_by', 'confirmed_by', 'user_id'];
const userExists = db.prepare('SELECT 1 FROM users WHERE id = ?');
function withoutMissingUsers(row) {
    const out = { ...row };
    for (const col of USER_COLUMNS) {
        if (out[col] != null && !userExists.get(out[col])) out[col] = null;
    }
    return out;
}

function upsert(name, row) {
    const cols = Object.keys(row);
    const keys = BY_NAME[name].key || ['id'];
    const updates = cols.filter(c => !keys.includes(c)).map(c => `${c} = excluded.${c}`);
    const nk = naturalKeyOf(name, row);
    if (nk && name === 'patient_metrics' && db.prepare('SELECT 1 FROM patient_metrics WHERE id = ?').get(row.id)) {
        // The backup's identity still exists (possibly deactivated). Preserve the other active
        // measurement as history before reactivating this one; renaming it would collide by id.
        db.prepare(`UPDATE patient_metrics SET deactivated_at = @now
            WHERE patient_id = @patient_id AND date = @date AND source = 'portal'
                AND deactivated_at IS NULL AND id <> @id`).run({ ...row, now: nowIso() });
    } else if (nk) {
        // The row with the same natural key takes the backup's id (nothing is deleted); the upsert below then updates it
        const sets = cols.filter(c => c !== 'id').map(c => `${c} = @${c}`);
        db.prepare(`UPDATE ${name} SET ${['id = @id', ...sets].join(', ')} WHERE ${nk.keys.map(k => `${k} = @${k}`).join(' AND ')} AND id <> @id ${nk.extra}`).run(row);
    }
    db.prepare(`
        INSERT INTO ${name} (${cols.join(', ')}) VALUES (${cols.map(c => `@${c}`).join(', ')})
        ON CONFLICT(${keys.join(', ')}) DO ${updates.length ? `UPDATE SET ${updates.join(', ')}` : 'NOTHING'}
    `).run(row);
}

// One active training session per patient (partial unique index). A session restored as 'active' while another one is
// active for the same patient comes in as 'abandoned': its series stay, nothing fails.
function fitsOneActive(name, row) {
    if (name !== 'workout_sessions' || row.status !== 'active') return row;
    const other = db.prepare("SELECT 1 FROM workout_sessions WHERE patient_id = ? AND status = 'active' AND id <> ?").get(row.patient_id, row.id);
    return other ? { ...row, status: 'abandoned', finished_at: row.finished_at ?? row.updated_at } : row;
}

// Throws (rolling everything back) when a row would touch another consultorio.
// custom_lines of an element as a list ([] when none or unreadable: the element check then passes nothing)
function linesOf(json) {
    if (!json) return [];
    try { return (JSON.parse(json) || []).filter(line => line && line.ingredientId); } catch { return []; }
}

// Recipe and food references of a format 2 template week, each with its kind (a recipe is not a food)
function weekRefsOf(json) {
    let week;
    try { week = JSON.parse(json); } catch { return []; }
    if (week?.version !== 2) return [];
    const refs = [];
    for (const meals of Object.values(week.days || {})) for (const list of Object.values(meals || {})) {
        for (const el of list || []) {
            if (el?.recipeId) refs.push({ kind: 'recipe', id: el.recipeId });
            if (el?.ingredientId) refs.push({ kind: 'food', id: el.ingredientId });
        }
    }
    return refs;
}

// onlyNew: rows whose id already exists are left as they are (browser data import)
const importBackup = db.transaction((ctx, backup, { onlyNew = false } = {}) => {
    backup = restoreRecipeCopies(ctx, backup);
    // Nutrient definitions are global, immutable from a consultorio backup.
    // Validate against the destination catalog, never definitions supplied by the file.
    for (const row of backup.tables.ingredient_nutrients || []) {
        if (!db.prepare('SELECT 1 FROM nutrients WHERE id = ?').get(row.nutrient_id)) {
            throw badRequest(`Nutriente desconocido: ${row.nutrient_id}; no se importó nada`);
        }
    }
    const portionMax = (backup.tables.ingredient_portions || []).reduce((n, row) => Math.max(n, Number(row.id) || 0), 0);
    const counts = {};
    const restoredWater = [];
    const seatsBefore = seatHoldersNow(ctx.orgId);
    const foreign = (where) => { throw badRequest(`El respaldo tiene datos de otro consultorio (${where}); no se importó nada`); };

    for (const { name, org, parent } of TABLES) {
        let imported = 0;
        if (BY_NAME[name].global) { counts[name] = 0; continue; }
        if (!onlyNew) replaceDetails(ctx, backup, name);
        for (const original of backup.tables[name] || []) {
            let row = fitsOneActive(name, withoutMissingUsers(withDefaults(name, withoutSecrets(name, org ? { ...original, org_id: ctx.orgId } : original))));
            if (name === 'ingredient_portions') row = restorePortion(ctx, row, portionMax);
            const keys = BY_NAME[name].key;
            const existing = keys && db.prepare(`SELECT 1 FROM ${name} WHERE ${keys.map(k => `${k} = @${k}`).join(' AND ')}`).get(row);
            const owner = BY_NAME[name].global ? ownerOf(name, row.id) : keys ? (existing ? ctx.orgId : undefined) : ownerOf(name, row.id);
            // Catalog foods are shared and read-only
            if (catalogRow(name, row)) continue;
            if (onlyNew && (owner !== undefined || naturalTaken(name, row))) continue;
            if (owner !== undefined && owner !== ctx.orgId) foreign(`${name} ${row.id}`);
            if (parent && ownerOf(parent[1], row[parent[0]]) !== ctx.orgId) foreign(`${name} ${row.id} → ${parent[1]}`);
            for (const [column, target] of Object.entries(REFERENCES[name] || {})) {
                if (row[column] == null) continue;
                const refOwner = ownerOf(target, row[column]);
                const catalogFood = ['ingredients', 'recipes', 'nutrients'].includes(target) && refOwner === null;
                if (refOwner !== ctx.orgId && !catalogFood) foreign(`${name}.${column}`);
            }
            if (name === 'set_logs') {
                const session = db.prepare('SELECT patient_id FROM workout_sessions WHERE id = ?').get(row.session_id)
                    ?? (backup.tables.workout_sessions || []).find(x => x.id === row.session_id);
                if (session && session.patient_id !== row.patient_id) throw badRequest('El respaldo tiene series de una paciente que no es la de su entrenamiento; no se importó nada');
            }
            // custom_lines is JSON: its foods must belong to this consultorio or to the common catalog
            if (name === 'week_planner_items' || name === 'patient_plan_items') {
                for (const line of linesOf(row.custom_lines)) {
                    const refOwner = ownerOf('ingredients', line.ingredientId);
                    if (refOwner !== ctx.orgId && refOwner !== null) foreign(`${name}.custom_lines`);
                }
            }
            // Format 2 templates: their recipes and foods must belong to this consultorio or to the common catalog
            if (name === 'diet_templates' && row.week_plan) {
                // ownerOf: undefined = not found, null = common catalog, otherwise the consultorio
                for (const { kind, id } of weekRefsOf(row.week_plan)) {
                    const owner = ownerOf(kind === 'recipe' ? 'recipes' : 'ingredients', id);
                    if (owner !== ctx.orgId && owner !== null) foreign(`diet_templates.week_plan`);
                }
            }
            const before = name === 'patient_portal_access' ? db.prepare('SELECT * FROM patient_portal_access WHERE id = ?').get(row.id) : null;
            // S-06: the email, the revocation and the pause of an access that exists here were decided after the backup was
            // made: the restore keeps them (so the password and the sessions stay too). A new access comes from the backup.
            if (before) row = { ...row, ...Object.fromEntries(ACCESS_STATE.map(c => [c, before[c]])) };
            upsert(name, row);
            if (name === 'water_logs') restoredWater.push(row);
            imported++;
        }
        counts[name] = imported;
    }

    // S-06: the accesses that start to count because of this restore (new, or of a patient brought back) respect the seats
    // like any other (the normal way answers 409)
    holdSeats(ctx, seatsBefore);

    // Meal elements of the restored plans and weeks: the backup's, reactivated or added by id; what it does not have is
    // deactivated. Old backups (no element tables) rebuild the elements from the restored one-recipe-per-meal tables.
    // Browser data (onlyNew) only fills in the elements that a plan or week does not have yet.
    // Only this consultorio's parents: a file can name (and onlyNew skips) rows of another one, which are never rebuilt
    const ownParents = (table) => (backup.tables[table] || []).map(r => r.id).filter(id => ownerOf(table, id) === ctx.orgId);
    mealItems.reconcileRestored('planner', ownParents('week_planner'),
        backup.tables.week_planner_items || [], Object.hasOwn(backup.tables, 'week_planner_items'), ctx, { onlyMissing: onlyNew });
    mealItems.reconcileRestored('plan', ownParents('patient_plans'),
        backup.tables.patient_plan_items || [], Object.hasOwn(backup.tables, 'patient_plan_items'), ctx, { onlyMissing: onlyNew });

    // A restored day's total and its taps must agree: its taps are the backup's. Any other tap of that day
    // stays in the table but counts 0 (nothing is deleted), so the sum of the taps is the day's total.
    for (const { patient_id: patientId, date } of restoredWater) {
        const kept = new Set((backup.tables.water_entries || []).filter(e => e.patient_id === patientId && e.date === date).map(e => e.id));
        for (const { id } of db.prepare('SELECT id FROM water_entries WHERE patient_id = ? AND date = ?').all(patientId, date)) {
            if (!kept.has(id)) db.prepare('UPDATE water_entries SET applied_ml = 0 WHERE id = ?').run(id);
        }
    }
    return counts;
});

module.exports = { exportBackup, checkBackup, importBackup };
