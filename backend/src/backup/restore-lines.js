// Only disposable detail rows, as when their normal editors replace a parent.
// Parent records, history and records created after the backup are preserved.
const { db } = require('../db/connection');
const { ownerOf } = require('./tables');
const { badRequest } = require('../lib/http');
const DETAILS = {
    recipe_ingredients: ['recipe_id', 'recipes', 'DELETE FROM recipe_ingredients WHERE recipe_id = ?'],
    patient_plan_meals: ['patient_plan_id', 'patient_plans', 'DELETE FROM patient_plan_meals WHERE patient_plan_id = ?'],
    week_planner_meals: ['planner_id', 'week_planner', 'DELETE FROM week_planner_meals WHERE planner_id = ?'],
    billing_invoice_items: ['invoice_id', 'billing_invoices', 'DELETE FROM billing_invoice_items WHERE invoice_id = ?'],
    billing_quote_items: ['quote_id', 'billing_quotes', 'DELETE FROM billing_quote_items WHERE quote_id = ?']
};
function replaceDetails(ctx, backup, name) {
    const detail = DETAILS[name];
    if (!detail || !Object.hasOwn(backup.tables, name)) return;
    const [fk, parent, clearSql] = detail;
    const parents = new Set((backup.tables[parent] || []).map(row => row.id));
    for (const row of backup.tables[name]) {
        const owner = ownerOf(name, row.id);
        if (owner !== undefined && owner !== ctx.orgId && owner !== null) {
            throw badRequest('El respaldo tiene líneas de otro consultorio; no se importó nada');
        }
    }
    for (const id of parents) {
        const owner = ownerOf(parent, id);
        if (owner === null) continue; // Shared catalog is immutable.
        if (owner !== ctx.orgId) throw badRequest('El respaldo tiene datos de otro consultorio; no se importó nada');
        db.prepare(clearSql).run(id);
    }
}
module.exports = { replaceDetails };
