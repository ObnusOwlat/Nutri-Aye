// Copies a week of the patient's plan (3c) into another week: its lists and its activity. The exercises get new ids, so
// the ticks of one week never mark the other. What the destination held is kept first as a version (nothing is deleted).
const { db } = require('../db/connection');
const { newId, nowIso, badRequest, notFound } = require('../lib/http');
const planner = require('./planner');
const mealItems = require('./meal-items');

const stmts = {
    insertVersion: db.prepare(`INSERT INTO week_versions (id, planner_id, week_number, saved_at, saved_by, reason, snapshot)
        VALUES (?, ?, ?, ?, ?, ?, ?)`),
    setActivity: db.prepare('UPDATE week_planner SET activity_plan = ?, updated_at = ? WHERE id = ?')
};

// The fields the server takes for an element (ids and names are not part of a week's content)
const wireItem = (i) => ({ day: i.day, mealType: i.mealType, kind: i.kind, recipeId: i.recipeId ?? null,
    ingredientId: i.ingredientId ?? null, grams: i.grams ?? null, customLines: i.customLines ?? null });

// The activity of a week with a new id for every item of every day
const withNewIds = (activity) => Object.fromEntries(Object.entries(activity || {})
    .map(([day, items]) => [day, (items || []).map(item => ({ ...item, id: newId() }))]));

const hasContent = (week) => !!week.items?.length || Object.values(week.activityPlan || {}).some(list => list?.length);

const copyWeek = db.transaction((ctx, fromId, toWeek) => {
    const source = planner.getById(ctx, fromId);
    if (!source) throw notFound('Planificación');
    if (source.weekNumber === toWeek) throw badRequest('Elegí otra semana para copiar');
    const target = planner.create(ctx, { patientId: source.patientId, weekNumber: toWeek });
    if (hasContent(target)) {
        stmts.insertVersion.run(newId(), target.id, target.weekNumber, nowIso(), ctx.userId ?? null, 'copia de otra semana',
            JSON.stringify({ items: (target.items || []).map(wireItem), activityPlan: target.activityPlan || {} }));
    }
    // The whole week is written: a slot the source does not have is cleared (its rows are deactivated, not deleted)
    mealItems.applyItems('planner', target.id, (source.items || []).map(wireItem), ctx, { trusted: true });
    stmts.setActivity.run(JSON.stringify(withNewIds(source.activityPlan)), nowIso(), target.id);
    mealItems.mirror('planner', target.id);
    return planner.getById(ctx, target.id);
});

module.exports = { copyWeek };
