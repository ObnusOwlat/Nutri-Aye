// Etiqueta «Sin registro hace N días» de la lista de pacientes: solo es una etiqueta, no cambia el estado.
// Desde 30 días sin registro clínico (medición, seguimiento o evaluación; o desde el alta). No aparece en archivados.
(function (root) {
    'use strict';
    const STALE_DAYS = 30;
    const DAY = 24 * 60 * 60 * 1000;
    const dayOf = (value) => String(value || '').slice(0, 10);
    const utc = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };

    // Días entre dos fechas AAAA-MM-DD (hacia adelante, sin importar la hora ni la zona)
    function daysBetween(fromIso, toIso) {
        return Math.round((utc(dayOf(toIso)) - utc(dayOf(fromIso))) / DAY);
    }

    // Texto de la etiqueta, o null si no corresponde mostrarla
    function staleLabel(patient, todayIso) {
        if (!patient || patient.status === 'archived') return null;
        if (!patient.lastRecordDate) return null;
        const days = daysBetween(patient.lastRecordDate, todayIso);
        return days >= STALE_DAYS ? `Sin registro hace ${days} días` : null;
    }

    // Paciente con el último registro al día de una fecha que se acaba de guardar (sin cambiar el original).
    // Una fecha más vieja no baja el último registro; una fecha inválida devuelve el mismo paciente.
    const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;
    function withRecordDate(patient, dateIso) {
        const day = dayOf(dateIso);
        if (!patient || !ISO_DAY.test(day)) return patient;
        const current = dayOf(patient.lastRecordDate);
        if (current && current >= day) return patient;
        return { ...patient, lastRecordDate: day };
    }

    const api = { STALE_DAYS, daysBetween, staleLabel, withRecordDate };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.PatientRecency = api;
})(globalThis);
