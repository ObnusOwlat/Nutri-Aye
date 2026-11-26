// Textos de una fila de la tabla de pacientes. Puro: no toca la pantalla. Los datos ausentes muestran «—».
(function (root) {
    'use strict';
    const DASH = '—';
    const str = (v) => (v == null ? '' : String(v).trim());

    function initialsOf(patient) {
        const first = str(patient?.firstName).charAt(0);
        const last = str(patient?.lastName).charAt(0);
        return (first + last).toUpperCase() || '?';
    }

    // Un decimal con coma: 65 → «65,0». Lo que no es número finito, «—».
    function decimal1(value) {
        if (value === '' || value == null) return DASH;
        const n = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
        return Number.isFinite(n) ? n.toFixed(1).replace('.', ',') : DASH;
    }

    // AAAA-MM-DD (o con hora) → DD/MM/AAAA. Otra cosa, «—».
    function dateDmy(value) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(str(value));
        return m ? `${m[3]}/${m[2]}/${m[1]}` : DASH;
    }

    // Lo que muestra cada celda de la fila. stale: el texto de la etiqueta o null (no cambia el estado).
    function rowData({ patient, age, sexLabel, latestMetrics, activePlan, lastRecordDate, stale }) {
        const ageText = Number.isFinite(age) ? String(age) : DASH;
        return {
            initials: initialsOf(patient),
            name: `${str(patient?.firstName)} ${str(patient?.lastName)}`.trim(),
            email: str(patient?.email),
            planActive: !!activePlan,
            age: ageText,
            sex: str(sexLabel) || DASH,
            weight: decimal1(latestMetrics?.weight),
            bmi: decimal1(latestMetrics?.bmi),
            lastRecord: dateDmy(lastRecordDate),
            stale: stale || ''
        };
    }

    const api = { initialsOf, decimal1, dateDmy, rowData };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.PatientRow = api;
})(globalThis);
