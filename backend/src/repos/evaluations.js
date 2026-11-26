// Evaluaciones nutricionales guardadas del paciente. Guardar = confirmar: solo entra una ecuación elegida con resultado
// completo (status ok y targetKcal > 0). Nada se borra: desactivar pone deactivated_at. ctx = { orgId, userId }.
const { db } = require('../db/connection');
const { newId, nowIso, badRequest } = require('../lib/http');
const { evaluateNutrition } = require('../lib/evaluation');

const stmts = {
    insert: db.prepare(`
        INSERT INTO patient_evaluations (id, org_id, patient_id, evaluation_date, engine_version, input_json, results_json,
            selected_equation_id, selected_equation_version, selected_source_json, target_kcal,
            confirmed_by, confirmed_at, created_by, created_at)
        VALUES (@id, @orgId, @patientId, @date, @engine, @input, @results, @equationId, @equationVersion, @source, @target,
            @userId, @now, @userId, @now)`),
    list: db.prepare(`
        SELECT e.*, u.name AS confirmed_by_name FROM patient_evaluations e LEFT JOIN users u ON u.id = e.confirmed_by
        WHERE e.patient_id = @patientId AND e.org_id = @orgId AND e.deactivated_at IS NULL
        ORDER BY e.evaluation_date DESC, e.created_at DESC, e.rowid DESC`),
    byId: db.prepare(`
        SELECT e.*, u.name AS confirmed_by_name FROM patient_evaluations e LEFT JOIN users u ON u.id = e.confirmed_by
        WHERE e.id = @id AND e.patient_id = @patientId AND e.org_id = @orgId AND e.deactivated_at IS NULL`),
    deactivate: db.prepare(`
        UPDATE patient_evaluations SET deactivated_at = @now, deactivated_by = @userId
        WHERE id = @id AND patient_id = @patientId AND org_id = @orgId AND deactivated_at IS NULL`)
};

// Lo que muestra el historial: fecha, ecuación elegida y kcal objetivo, sin los resultados completos
function summary(row) {
    const selected = JSON.parse(row.results_json).selected;
    return {
        id: row.id, evaluationDate: row.evaluation_date,
        equationId: row.selected_equation_id, equationVersion: row.selected_equation_version,
        equationName: selected?.name ?? row.selected_equation_id,
        restingKcal: selected?.restingKcal ?? null, totalKcal: selected?.totalKcal ?? null, targetKcal: row.target_kcal,
        confirmedBy: row.confirmed_by, confirmedByName: row.confirmed_by_name ?? null, confirmedAt: row.confirmed_at,
        engineVersion: row.engine_version, createdAt: row.created_at
    };
}

const detail = (row) => ({
    ...summary(row), source: JSON.parse(row.selected_source_json),
    input: JSON.parse(row.input_json), results: JSON.parse(row.results_json)
});

const list = (ctx, patientId) => stmts.list.all({ patientId, orgId: ctx.orgId }).map(summary);

function get(ctx, patientId, id) {
    const row = stmts.byId.get({ id, patientId, orgId: ctx.orgId });
    return row ? detail(row) : null;
}

// input ya pasó por validate. Devuelve la evaluación guardada, o lanza 400 si la elegida no sirve para guardar.
function save(ctx, patientId, input) {
    const results = evaluateNutrition(input);
    const chosen = results.selected;
    if (!chosen) throw badRequest('Elegí una ecuación para guardar la evaluación');
    if (chosen.status !== 'ok' || !(chosen.targetKcal > 0)) {
        throw badRequest(chosen.status === 'missing_data'
            ? `A la ecuación elegida le faltan datos: ${chosen.missing.join(', ')}`
            : 'La ecuación elegida no da un resultado válido; revisá los datos o el objetivo');
    }
    const id = newId();
    stmts.insert.run({
        id, orgId: ctx.orgId, patientId, date: results.evaluationDate, engine: results.version,
        input: JSON.stringify(results.input), results: JSON.stringify(results),
        equationId: chosen.id, equationVersion: chosen.version, source: JSON.stringify(chosen.source),
        target: chosen.targetKcal, userId: ctx.userId, now: nowIso()
    });
    return get(ctx, patientId, id);
}

const deactivate = (ctx, patientId, id) =>
    stmts.deactivate.run({ id, patientId, orgId: ctx.orgId, userId: ctx.userId, now: nowIso() }).changes > 0;

module.exports = { list, get, save, deactivate };
