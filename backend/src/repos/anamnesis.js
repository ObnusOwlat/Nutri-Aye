// Anamnesis (historia clínica) of a patient: the form's own answers, one row per patient.
// Allergies, conditions and medication are the patient's conditions, and physical activity
// is the patient's own field: the form edits them in place, so the planner keeps reading them.
// Every write goes through the audit log (values before and after, user and date).
const { db } = require('../db/connection');
const patients = require('./patients');
const { tracked } = require('../audit/log');
const { nowIso } = require('../lib/http');

const stmts = {
    get: db.prepare('SELECT * FROM patient_anamnesis WHERE patient_id = ?'),
    upsert: db.prepare(`
        INSERT INTO patient_anamnesis (patient_id, data, created_by, updated_by, created_at, updated_at)
        VALUES (@patientId, @data, @userId, @userId, @now, @now)
        ON CONFLICT(patient_id) DO UPDATE SET data = @data, updated_by = @userId, updated_at = @now
    `)
};

// Gineco-obstétricos belong only to a woman's record: for anyone else the section is not kept
function forSex(data, patient) {
    const { gineco, ...rest } = data;
    return patient.gender === 'female' && gineco !== undefined ? { ...rest, gineco } : rest;
}

// Name, birth date and contact come from the patient; the form does not repeat them
const headerOf = (patient) => ({
    id: patient.id, firstName: patient.firstName, lastName: patient.lastName, dateOfBirth: patient.dateOfBirth,
    gender: patient.gender, phone: patient.phone, email: patient.email, address: patient.address
});

function get(ctx, patientId) {
    const patient = patients.getById(ctx, patientId);
    if (!patient) return null;
    const row = stmts.get.get(patientId);
    const detail = patients.getDetail(ctx, patientId);
    return {
        patient: headerOf(patient),
        data: forSex(row ? JSON.parse(row.data) : {}, patient),
        physicalActivity: patient.physicalActivity,
        conditions: detail.conditions,
        updatedAt: row?.updated_at ?? null
    };
}

// data: the form's answers (validated by validation/anamnesis.js). physicalActivity: optional, merged
// into the patient's own activity so the fields the form does not show (goals) are kept.
function save(ctx, patientId, { data, physicalActivity }) {
    return db.transaction(() => {
        const patient = patients.getById(ctx, patientId);
        if (!patient) return null;
        tracked(ctx, 'anamnesis', patientId, () => {
            stmts.upsert.run({ patientId, data: JSON.stringify(forSex(data, patient)), userId: ctx.userId ?? null, now: nowIso() });
            return { id: patientId };
        });
        if (physicalActivity) {
            const merged = { ...patient.physicalActivity, ...physicalActivity };
            tracked(ctx, 'patient', patientId, () => patients.update(ctx, patientId, { physicalActivity: merged }));
        }
        return get(ctx, patientId);
    })();
}

module.exports = { get, save, forSex };
