// Plain text only. Escape at the rendering boundary if inserting into HTML.
(function (root) {
    'use strict';
    const positive = value => Number.isFinite(value) && value > 0;
    const format = value => String(value).replace('.', ',');
    function formatDose(dose = {}) {
        if (!dose || typeof dose !== 'object') return '';
        const parts = [];
        if (positive(dose.reps)) parts.push(positive(dose.sets)
            ? `${format(dose.sets)} × ${format(dose.reps)}` : `${format(dose.reps)} reps`);
        else if (positive(dose.sets)) parts.push(`${format(dose.sets)} series`);
        if (positive(dose.weightKg)) parts.push(`${format(dose.weightKg)} kg`);
        if (positive(dose.minutes)) parts.push(`${format(dose.minutes)} min`);
        return parts.join(' · ');
    }
    if (typeof module === 'object' && module.exports) module.exports = { formatDose };
    else root.DoseFormat = { formatDose };
})(globalThis);
