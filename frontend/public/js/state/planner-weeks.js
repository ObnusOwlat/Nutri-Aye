/**
 * state/planner-weeks.js - The patient's four weeks (3c): her cycle (how many weeks, the day it starts) and copying one
 * week into another. The server decides which week each day is; here only the calls.
 */

Object.assign(State, (function() {
    const S = State;
    const enc = encodeURIComponent;
    const cycles = {}; // patientId -> { weeks, startDate } as the server last sent it

    async function loadCycle(patientId) {
        cycles[patientId] = await S._api('GET', `/api/patients/${enc(patientId)}/cycle`);
        return cycles[patientId];
    }
    const getCycle = (patientId) => cycles[patientId] || null;

    // restart: the cycle starts again today (the server takes the consultorio's day)
    async function saveCycle(patientId, changes) {
        cycles[patientId] = await S._api('PUT', `/api/patients/${enc(patientId)}/cycle`, changes);
        return cycles[patientId];
    }

    // The week's saved planner goes into another week. Its content is replaced; the server keeps the old one as a version
    async function copyPatientWeek(patientId, fromWeek, toWeek) {
        const fromId = S.plannerIdOf(patientId, fromWeek);
        if (!fromId) throw new Error('La semana todavía no está guardada: guardala antes de copiarla');
        return S._api('POST', `/api/planner/${enc(fromId)}/copy`, { toWeek });
    }

    return { loadCycle, getCycle, saveCycle, copyPatientWeek };
})());
