// Catálogo de planes de la plataforma (platform_plans). Los planes no se borran: se desactivan.
const { db } = require('../db/connection');
const { newId, nowIso } = require('../lib/http');

const stmts = {
    all: db.prepare('SELECT * FROM platform_plans ORDER BY active DESC, price'),
    byId: db.prepare('SELECT * FROM platform_plans WHERE id = ?'),
    insert: db.prepare(`
        INSERT INTO platform_plans (id, name, patient_seats, price, currency, period_months, active, created_at)
        VALUES (@id, @name, @patientSeats, @price, @currency, @periodMonths, 1, @now)
    `),
    update: db.prepare(`
        UPDATE platform_plans SET name = @name, patient_seats = @patientSeats, price = @price, currency = @currency,
            period_months = @periodMonths, active = @active,
            deactivated_at = CASE WHEN @active = 1 THEN NULL ELSE COALESCE(deactivated_at, @now) END
        WHERE id = @id
    `)
};

const listPlans = () => stmts.all.all();
const getPlan = (id) => stmts.byId.get(id) || null;

function createPlan({ name, patientSeats, price, currency, periodMonths }) {
    const id = newId();
    stmts.insert.run({ id, name, patientSeats, price, currency: currency ?? 'PYG', periodMonths: periodMonths ?? 1, now: nowIso() });
    return getPlan(id);
}

// Partial update: only the fields given change. active: false deactivates it.
function updatePlan(id, fields) {
    const current = getPlan(id);
    if (!current) return null;
    const merged = {
        name: fields.name ?? current.name,
        patientSeats: fields.patientSeats ?? current.patient_seats,
        price: fields.price ?? current.price,
        currency: fields.currency ?? current.currency,
        periodMonths: fields.periodMonths ?? current.period_months,
        active: fields.active === undefined ? current.active : (fields.active ? 1 : 0)
    };
    stmts.update.run({ id, ...merged, now: nowIso() });
    return getPlan(id);
}

module.exports = { listPlans, getPlan, createPlan, updatePlan };
