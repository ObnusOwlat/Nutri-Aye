// Which consultorio owns each backed-up row. Tables with org_id are owned
// directly; the rest through their parent row (fk -> parent table).
const { db } = require('../db/connection');

// Parents first (import order)
const TABLES = [
    { name: 'ingredients', org: true },
    { name: 'nutrients', global: true, key: ['id'] },
    { name: 'ingredient_nutrients', parent: ['ingredient_id', 'ingredients'], key: ['ingredient_id', 'nutrient_id'] },
    { name: 'ingredient_allergen_overrides', org: true, key: ['org_id', 'ingredient_id', 'allergen'] },
    // Las medidas caseras ("1 taza = 128 g") viajan con su alimento: sin esto un
    // restore las pierde en silencio, y las recetas que las usan vuelven a
    // mostrarse solo en gramos.
    { name: 'ingredient_portions', parent: ['ingredient_id', 'ingredients'] },
    { name: 'recipes', org: true },
    { name: 'recipe_ingredients', parent: ['recipe_id', 'recipes'] },
    // Billing clients before patients: patients.billing_client_id points to them
    { name: 'billing_company', org: true },
    { name: 'billing_pdf_config', parent: ['company_id', 'billing_company'] },
    { name: 'billing_clients', org: true },
    { name: 'patients', org: true },
    { name: 'patient_targets', parent: ['patient_id', 'patients'], key: ['patient_id', 'target_key'] },
    { name: 'patient_metrics', parent: ['patient_id', 'patients'] },
    { name: 'patient_conditions', parent: ['patient_id', 'patients'] },
    { name: 'patient_plans', parent: ['patient_id', 'patients'] },
    { name: 'patient_plan_meals', parent: ['patient_plan_id', 'patient_plans'] },
    { name: 'patient_plan_items', parent: ['patient_plan_id', 'patient_plans'] },
    // Evaluación nutricional (migración 37): foto completa de lo elegido; org: true + parent, como las filas del portal
    { name: 'patient_evaluations', org: true, parent: ['patient_id', 'patients'] },
    { name: 'patient_progress', parent: ['patient_id', 'patients'] },
    { name: 'week_planner', parent: ['patient_id', 'patients'] },
    { name: 'week_planner_meals', parent: ['planner_id', 'week_planner'] },
    { name: 'week_planner_items', parent: ['planner_id', 'week_planner'] },
    // 3c: the cycle (weeks and start) of the patient, and the versions kept when a week was replaced by a copy
    { name: 'patient_cycles', parent: ['patient_id', 'patients'], key: ['patient_id'] },
    { name: 'week_versions', parent: ['planner_id', 'week_planner'] },
    // Portal: who may enter and the exercises ticked. Sessions are not backed up (they are temporary)
    // org: restored into another consultorio it takes that consultorio's id; the patient's id must also belong to it
    { name: 'patient_portal_access', org: true, parent: ['patient_id', 'patients'] },
    { name: 'exercise_checks', parent: ['patient_id', 'patients'] },
    // org: restored elsewhere it takes that consultorio, and its patient must belong to it too (as portal access)
    { name: 'progression_suggestions', org: true, parent: ['patient_id', 'patients'] },
    { name: 'meal_checks', parent: ['patient_id', 'patients'] },
    // Training (migration 30): the session is the patient's (org: true, as the other portal rows); its series go with it
    { name: 'workout_sessions', org: true, parent: ['patient_id', 'patients'] },
    { name: 'set_logs', parent: ['session_id', 'workout_sessions'] },
    { name: 'water_logs', parent: ['patient_id', 'patients'] },
    { name: 'water_entries', parent: ['patient_id', 'patients'] },
    // NOT in the backup (none of these): push_subscriptions, reminder_prefs and push_deliveries belong to one
    // device and one domain; restoring them elsewhere would send to phones that never asked for it. See migration 26.
    { name: 'billing_invoices', org: true },
    { name: 'billing_invoice_items', parent: ['invoice_id', 'billing_invoices'] },
    { name: 'billing_quotes', org: true },
    { name: 'billing_quote_items', parent: ['quote_id', 'billing_quotes'] },
    { name: 'billing_payment_methods', org: true },
    { name: 'billing_payments', org: true },
    { name: 'diet_templates', org: true },
    { name: 'activity_templates', org: true },
    { name: 'day_templates', org: true }
];
const BY_NAME = Object.fromEntries(TABLES.map(t => [t.name, t]));

// Other columns that point to consultorio data: they must stay inside the consultorio
const REFERENCES = {
    ingredient_nutrients: { nutrient_id: 'nutrients' },
    ingredient_allergen_overrides: { ingredient_id: 'ingredients' },
    recipe_ingredients: { ingredient_id: 'ingredients' },
    week_planner_meals: { recipe_id: 'recipes' },
    patient_plan_meals: { recipe_id: 'recipes' },
    week_planner_items: { recipe_id: 'recipes', ingredient_id: 'ingredients' },
    patient_plan_items: { recipe_id: 'recipes', ingredient_id: 'ingredients' },
    patients: { billing_client_id: 'billing_clients' },
    billing_clients: { company_id: 'billing_company' },
    billing_invoices: { client_id: 'billing_clients', company_id: 'billing_company' },
    billing_quotes: { client_id: 'billing_clients', company_id: 'billing_company' },
    billing_payment_methods: { company_id: 'billing_company' },
    billing_payments: { invoice_id: 'billing_invoices', method_id: 'billing_payment_methods' },
    // Training: the series and the session must belong to the same patient, and that patient to this consultorio
    workout_sessions: { patient_id: 'patients' },
    set_logs: { patient_id: 'patients' }
};

// SQL condition selecting the consultorio's rows of a table (named param @orgId)
function ownedWhere(name) {
    const table = BY_NAME[name];
    if (table.global) return '1 = 1';
    if (table.org) return 'org_id = @orgId';
    const [fk, parent] = table.parent;
    return `${fk} IN (SELECT id FROM ${parent} WHERE ${ownedWhere(parent)})`;
}

// Columns that never travel in a backup, in either direction: the patient's password is theirs alone, so a consultorio
// can neither download its hash nor set one by importing a made-up file. Listed by table; a new secret column goes here.
const SECRET_COLUMNS = { patient_portal_access: ['password_hash', 'password_set_at'] };

const withoutSecrets = (name, row) => {
    const out = { ...row };
    for (const column of SECRET_COLUMNS[name] || []) delete out[column];
    return out;
};

// Export query; catalog foods are included only when the consultorio's recipes use them
function exportSql(name) {
    if (name === 'ingredient_portions') return `SELECT * FROM ingredient_portions WHERE ingredient_id IN (${exportSql('ingredients').replace('SELECT *', 'SELECT id')})`;
    if (name === 'ingredients') {
        // Catalog foods used by the consultorio's recipes, by its meal elements, or inside their custom lines
        const elementFoods = `SELECT ingredient_id FROM week_planner_items WHERE ingredient_id IS NOT NULL AND ${ownedWhere('week_planner_items')}
            UNION SELECT ingredient_id FROM patient_plan_items WHERE ingredient_id IS NOT NULL AND ${ownedWhere('patient_plan_items')}
            UNION SELECT json_extract(j.value, '$.ingredientId') FROM week_planner_items w, json_each(w.custom_lines) j
                WHERE w.custom_lines IS NOT NULL AND ${ownedWhere('week_planner_items')}
            UNION SELECT json_extract(j.value, '$.ingredientId') FROM patient_plan_items w, json_each(w.custom_lines) j
                WHERE w.custom_lines IS NOT NULL AND ${ownedWhere('patient_plan_items')}`;
        return `SELECT * FROM ingredients WHERE org_id = @orgId OR (org_id IS NULL AND (id IN (
            SELECT ingredient_id FROM recipe_ingredients WHERE ${ownedWhere('recipe_ingredients')}) OR id IN (
            SELECT ingredient_id FROM ingredient_allergen_overrides WHERE org_id = @orgId) OR id IN (${elementFoods})))`;
    }
    if (SECRET_COLUMNS[name]) {
        const columns = db.prepare(`PRAGMA table_info(${name})`).all().map(c => c.name).filter(c => !SECRET_COLUMNS[name].includes(c));
        return `SELECT ${columns.join(', ')} FROM ${name} WHERE ${ownedWhere(name)}`;
    }
    return `SELECT * FROM ${name} WHERE ${ownedWhere(name)}`;
}

// undefined = row does not exist; null = catalog (no owner); otherwise the org id
function ownerOf(name, id) {
    const table = BY_NAME[name];
    if (table.global) return db.prepare(`SELECT 1 FROM ${name} WHERE id = ?`).get(id) ? null : undefined;
    if (table.org) {
        const row = db.prepare(`SELECT org_id FROM ${name} WHERE id = ?`).get(id);
        return row ? row.org_id : undefined;
    }
    const [fk, parent] = table.parent;
    const row = db.prepare(`SELECT ${fk} AS parent_id FROM ${name} WHERE id = ?`).get(id);
    return row ? ownerOf(parent, row.parent_id) : undefined;
}

module.exports = { TABLES, BY_NAME, REFERENCES, SECRET_COLUMNS, withoutSecrets, exportSql, ownerOf };
