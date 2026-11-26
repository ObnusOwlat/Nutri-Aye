// How each audited entity is read for its before/after snapshot.
// patientId links an entry to a patient's history.
const { db } = require('../db/connection');

const lines = (sql) => (id) => db.prepare(sql).all(id);

// Active elements of a week or a plan, with their names, so the history can say what was added or removed.
// The old one-recipe-per-meal tables are not read: entries saved before 3b keep the 'meals' they stored.
// A patient plan's elements are read as the plan itself reads them (with the fallback for plans saved before 3b),
// so the 'before' of a change is what the plan really held. Lazy require: the repo prepares statements when loaded.
const planItemsOf = (id) => require('../repos/meal-items').listFor('plan', id).map(i => ({
    day: i.day, meal_type: i.mealType, position: i.position, kind: i.kind, recipe_id: i.recipeId, recipe_name: i.recipeName,
    ingredient_id: i.ingredientId, ingredient_name: i.ingredientName, grams: i.grams,
    custom_lines: i.customLines ? JSON.stringify(i.customLines) : null
}));

const ITEMS_SQL = (table, parent) => `SELECT i.day, i.meal_type, i.position, i.kind, i.recipe_id, r.name AS recipe_name,
        i.ingredient_id, f.name AS ingredient_name, i.grams, i.custom_lines
    FROM ${table} i LEFT JOIN recipes r ON r.id = i.recipe_id LEFT JOIN ingredients f ON f.id = i.ingredient_id
    WHERE i.${parent} = ? AND i.deactivated_at IS NULL ORDER BY i.day, i.meal_type, i.position, i.rowid`;

// { a: { b: 1 } } -> { 'a.b': 1 }; lists are kept as JSON text
function flatten(object, prefix = '') {
    const out = {};
    for (const [key, value] of Object.entries(object || {})) {
        const path = prefix ? `${prefix}.${key}` : key;
        if (value && typeof value === 'object' && !Array.isArray(value)) Object.assign(out, flatten(value, path));
        else out[path] = Array.isArray(value) ? JSON.stringify(value) : value;
    }
    return out;
}

const ENTITIES = {
    patient: { table: 'patients', patientId: (row, id) => id },
    metric: { table: 'patient_metrics', patientId: (row) => row.patient_id },
    // The form's answers, flattened to "section.field" so each change shows its own before and after
    anamnesis: {
        table: 'patient_anamnesis',
        patientId: (row, id) => id,
        read: (id) => {
            const row = db.prepare('SELECT data FROM patient_anamnesis WHERE patient_id = ?').get(id);
            return row ? flatten(JSON.parse(row.data)) : null;
        }
    },
    condition: { table: 'patient_conditions', patientId: (row) => row.patient_id },
    planner: {
        table: 'week_planner',
        patientId: (row) => row.patient_id,
        extra: { items: lines(ITEMS_SQL('week_planner_items', 'planner_id')) }
    },
    plan: {
        table: 'patient_plans',
        patientId: (row) => row.patient_id,
        extra: { items: planItemsOf }
    },
    // Sin results_json (pesado y se puede recalcular de input_json): la auditoría guarda quién, cuándo y qué ecuación
    evaluation: {
        table: 'patient_evaluations',
        patientId: (row) => row.patient_id,
        read: (id) => {
            const { results_json: omitted, ...row } = db.prepare('SELECT * FROM patient_evaluations WHERE id = ?').get(id) || {};
            return omitted === undefined ? null : row;
        }
    },
    progress: { table: 'patient_progress', patientId: (row) => row.patient_id },
    portal: { table: 'patient_portal_access', patientId: (row) => row.patient_id },
    template: { table: 'diet_templates' },
    routine: { table: 'activity_templates' },
    dayTemplate: { table: 'day_templates' },
    recipe: {
        table: 'recipes',
        extra: { ingredients: lines('SELECT ingredient_id, grams FROM recipe_ingredients WHERE recipe_id = ? ORDER BY ingredient_id') }
    },
    ingredient: { table: 'ingredients' },
    billing_client: { table: 'billing_clients' },
    invoice: {
        table: 'billing_invoices',
        extra: { items: lines('SELECT description, quantity, unit_price, type FROM billing_invoice_items WHERE invoice_id = ? ORDER BY rowid') }
    },
    quote: {
        table: 'billing_quotes',
        extra: { items: lines('SELECT description, quantity, unit_price, type FROM billing_quote_items WHERE quote_id = ? ORDER BY rowid') }
    },
    payment: { table: 'billing_payments' },
    payment_method: { table: 'billing_payment_methods' },
    company: { table: 'billing_company' },
    pdf_config: { table: 'billing_pdf_config' },
    // A user as seen by one consultorio: name, email and their role there
    user: {
        read: (id, ctx) => db.prepare(`
            SELECT u.id, u.name, u.email, m.role, m.deactivated_at, m.deactivated_by
            FROM users u JOIN memberships m ON m.user_id = u.id AND m.org_id = ?
            WHERE u.id = ?
        `).get(ctx.orgId, id)
    }
};

// Columns that are noise in a diff, or must never be copied into the log
const IGNORED = new Set(['created_at', 'updated_at', 'org_id', 'company_id', 'id']);
const HIDDEN = new Set(['password_hash', 'photo', 'logo_b64']);

// Plain object with the entity's current values, or null if it does not exist
function snapshot(entity, id, ctx) {
    const def = ENTITIES[entity];
    if (!def) throw new Error(`Entidad sin auditoría: ${entity}`);
    const row = def.read ? def.read(id, ctx) : db.prepare(`SELECT * FROM ${def.table} WHERE id = ?`).get(id);
    if (!row) return null;
    const values = {};
    for (const [key, value] of Object.entries(row)) {
        if (IGNORED.has(key)) continue;
        values[key] = HIDDEN.has(key) ? (value ? '(oculto)' : null) : value;
    }
    for (const [key, read] of Object.entries(def.extra || {})) values[key] = read(id);
    return values;
}

const patientIdOf = (entity, values, id) => (values && ENTITIES[entity].patientId ? ENTITIES[entity].patientId(values, id) : null);

module.exports = { ENTITIES, snapshot, patientIdOf };
