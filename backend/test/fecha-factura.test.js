process.env.APP_TZ = 'America/Asuncion';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { admin } = require('./helpers');
const clients = require('../src/repos/billing/clients');
const { quotes } = require('../src/repos/billing/documents');
const { quoteToInvoice } = require('../src/repos/billing/convert');
const patients = require('../src/repos/patients');
const plans = require('../src/repos/plans');

for (const [instant, expected] of [
    ['2026-11-04T15:00:00Z', '2026-11-04'],
    ['2026-11-05T01:30:00Z', '2026-11-04'],
    ['2026-11-05T02:59:59Z', '2026-11-04'],
    ['2026-11-05T03:00:00Z', '2026-11-05']
]) {
    test(`conversión usa el día civil del consultorio: ${instant}`, t => {
        const client = clients.create(admin, { name: 'Cliente ficticio', country: 'Paraguay', type: 'INDIVIDUAL' });
        const quote = quotes.create(admin, { clientId: client.id, date: '2026-11-01', status: 'DRAFT', discount: 0 });
        t.mock.timers.enable({ apis: ['Date'], now: new Date(instant) });
        const { invoice } = quoteToInvoice(admin, quote.id);
        assert.equal(invoice.date, expected);
        assert.equal(quotes.getById(admin, quote.id).status, 'ACCEPTED');
    });
    test(`medición sin fecha usa el día civil del consultorio: ${instant}`, t => {
        const patient = patients.create(admin, { firstName: 'Paciente', lastName: 'Ficticia' });
        t.mock.timers.enable({ apis: ['Date'], now: new Date(instant) });
        assert.equal(patients.addMetric(patient.id, { activityLevel: 'sedentary' }).date, expected);
        assert.equal(patients.addMetric(patient.id, { date: '2026-10-20', activityLevel: 'sedentary' }).date, '2026-10-20');
    });
    test(`plan sin fecha usa el día civil: ${instant}`, t => {
        const patient = patients.create(admin, { firstName: 'Paciente', lastName: 'Planes ficticios' });
        const planData = { name: 'Plan ficticio', dietGoal: 'maintenance', dailyTarget: 2000, status: 'draft' };
        t.mock.timers.enable({ apis: ['Date'], now: new Date(instant) });
        assert.equal(plans.createPlan(admin, patient.id, planData).startDate, expected);
        assert.equal(plans.createPlan(admin, patient.id, { ...planData, startDate: '2026-10-20' }).startDate, '2026-10-20');
    });
    test(`seguimiento sin fecha usa el día civil: ${instant}`, t => {
        const patient = patients.create(admin, { firstName: 'Paciente', lastName: 'Seguimiento ficticio' });
        const progressData = { adherence: 50, energyLevel: 5, sleepQuality: 5, mood: 5 };
        t.mock.timers.enable({ apis: ['Date'], now: new Date(instant) });
        assert.equal(plans.createProgress(patient.id, progressData).date, expected);
        assert.equal(plans.createProgress(patient.id, { ...progressData, date: '2026-10-20' }).date, '2026-10-20');
    });
}
