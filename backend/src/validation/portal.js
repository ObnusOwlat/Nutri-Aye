// Patient portal: enabling access (staff), ticking exercises and marking meals (patient)
const { z } = require('./index');
const { MEAL_TYPES } = require('../constants');

// YYYY-MM-DD that exists in the calendar: no month 13, no 2026-02-29, no day 32
const isRealDate = (value) => {
    const [y, m, d] = value.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};
const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (AAAA-MM-DD)').refine(isRealDate, 'Esa fecha no existe');

const portalEnable = z.object({
    googleEmail: z.string().trim().toLowerCase().email().max(200)
});

const exerciseCheck = z.object({
    date: calendarDate,
    itemId: z.string().trim().min(1).max(64),
    done: z.boolean(),
    // How hard it was. Optional: no answer counts as 'ok' in the progression rules
    effort: z.enum(['easy', 'ok', 'hard']).nullish()
});

const portalDay = z.object({
    date: calendarDate.optional()
});

const mealCheck = z.object({
    date: calendarDate,
    mealType: z.enum(MEAL_TYPES),
    status: z.enum(['followed', 'skipped', 'other']).nullable(),
    note: z.string().trim().max(140).nullable().optional()
});

const checksRange = z.object({
    from: calendarDate,
    to: calendarDate
});

// One tap of water: the browser's id for it (repeats change nothing) and the amount, negative to undo
const waterTap = z.object({
    date: calendarDate,
    tapId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Identificador de toque inválido'),
    deltaMl: z.number().int().min(-2000).max(2000).refine(v => v !== 0, 'Cantidad inválida')
}).strict();

// Reminders: a phone's subscription as the browser gives it, the patient's times, the weigh-in day
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const pushSubscription = z.object({
    endpoint: z.string().min(1).max(1024),
    keys: z.object({
        p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/, 'Clave de aviso inválida'),
        auth: z.string().regex(/^[A-Za-z0-9_-]{20,30}$/, 'Clave de aviso inválida')
    }).strict(),
    userAgentHint: z.string().max(80).optional()
}).strict();

const pushEndpoint = z.object({ endpoint: z.string().min(1).max(1024) }).strict();

const reminders = z.object({
    enabled: z.boolean(),
    mealTimes: z.record(z.enum(MEAL_TYPES), z.string().regex(HHMM, 'Hora inválida (HH:MM)')).default({}),
    quietFrom: z.string().regex(HHMM, 'Hora inválida (HH:MM)').optional(),
    quietTo: z.string().regex(HHMM, 'Hora inválida (HH:MM)').optional()
}).strict();

// Set by the nutricionista: weekday 0 = monday, or null to stop the weigh-in reminder
const weighDay = z.object({
    weekday: z.number().int().min(0).max(6).nullable(),
    time: z.string().regex(HHMM, 'Hora inválida (HH:MM)').nullable()
}).strict();

const shoppingQuery = z.object({
    week: calendarDate.optional()
});

// Deshacer: the browser's id for this undo (a repeat changes nothing); the day it belongs to
const waterUndo = z.object({
    date: calendarDate,
    tapId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Identificador de toque inválido')
}).strict();

// Training (P1): the day to start, and one series as the patient did it (what she typed, not the plan)
const workoutStart = z.object({ date: calendarDate }).strict();
const workoutSet = z.object({
    clientId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Identificador de serie inválido'),
    sessionId: z.string().min(1).max(64),       // the session the series was made in (never the one active at arrival)
    writtenAt: z.string().min(10).max(40),      // when the app wrote it (ISO), to keep the newest
    itemId: z.string().trim().min(1).max(64),
    setIndex: z.number().int().min(1).max(20),
    reps: z.number().int().min(0).max(200).nullish(),
    weightKg: z.number().min(0).max(500).nullish(),
    minutes: z.number().int().min(0).max(600).nullish(),
    done: z.boolean(),
    effort: z.enum(['easy', 'ok', 'hard']).nullish()
}).strict();

module.exports = { portalEnable, exerciseCheck, mealCheck, portalDay, checksRange, waterTap, waterUndo, shoppingQuery, pushSubscription, pushEndpoint, reminders, weighDay, workoutStart, workoutSet };
