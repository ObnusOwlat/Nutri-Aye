/**
 * evaluation-results.js - Pestaña "Evaluación": el resultado en vivo. Una tabla con todas las ecuaciones (reposo / total /
 * total con objetivo), "falta dato" donde corresponde y los avisos de cada una. La nutricionista elige una.
 * Redondea solo para mostrar: los valores del servidor (y lo guardado) quedan completos.
 */
const EvaluationResults = (function() {
    const esc = (v) => (typeof UI !== 'undefined' ? UI.escapeHtml(v) : String(v ?? ''));
    const fmt = (n, digits = 0) => (n == null ? '—' : Number(n).toLocaleString('es-PY', { minimumFractionDigits: digits, maximumFractionDigits: digits }));

    const MISSING = {
        weightKg: 'peso', heightCm: 'talla', ageYears: 'edad o fecha de nacimiento', sex: 'sexo (masculino o femenino)',
        fatFreeMassKg: '% de grasa con método y fecha', bodyFat: '% de grasa', waistCm: 'cintura', hipCm: 'cadera'
    };
    const missingText = (keys) => keys.map(k => MISSING[k] || k).join(', ');

    const SEXLESS_NOTE = 'Sexo, edad y talla no se completan solos: si falta uno, la ecuación que lo usa no se calcula.';

    function anthropometryHtml(a) {
        const row = (m, digits) => {
            if (m.status === 'not_requested') return `<li><strong>${esc(m.name)}:</strong> no solicitado</li>`;
            if (m.status !== 'ok') return `<li><strong>${esc(m.name)}:</strong> <span class="text-muted">falta dato: ${esc(missingText(m.missing))}</span></li>`;
            const note = m.derived ? ' <small class="text-muted">(derivada del % de grasa y su método)</small>' : '';
            return `<li><strong>${esc(m.name)}:</strong> ${fmt(m.value, digits)} ${m.unit === 'ratio' ? '' : esc(m.unit)}${note}</li>`;
        };
        return `<ul class="evaluation-anthro">${row(a.bmi, 1)}${row(a.waistHipRatio, 2)}${row(a.fatFreeMass, 1)}${row(a.referenceWeight, 1)}${row(a.adjustedWeight, 1)}</ul>
            <p class="text-muted evaluation-note">Valores aritméticos, sin diagnóstico ni clasificación de riesgo.</p>`;
    }

    function rowHtml(id, e, chosen) {
        const ok = e.status === 'ok';
        const state = e.status === 'missing_data' ? `<span class="evaluation-missing">Falta dato: ${esc(missingText(e.missing))}</span>`
            : e.status === 'invalid_result' ? `<span class="evaluation-missing">${e.goalConflict
                ? 'No se puede elegir este resultado'
                : 'Resultado no válido con estos datos'}</span>` : '';
        const cell = (n) => (ok || n != null ? fmt(n) : '—');
        // kcal/kg da el total directo: el reposo queda en blanco a propósito, no es un dato faltante
        const resting = e.basis === 'total_rule' ? '<span class="text-muted" title="Regla práctica: da el total directo">n/c</span>' : cell(e.restingKcal);
        return `<tr class="${chosen === id ? 'evaluation-row--chosen' : ''}">
            <td><label class="evaluation-pick"><input type="radio" name="equation" value="${esc(id)}" ${ok ? '' : 'disabled'} ${chosen === id ? 'checked' : ''}>
                <span><strong>${esc(e.name)}</strong><small class="text-muted">${esc(e.version)}</small></span></label></td>
            <td class="num">${resting}</td><td class="num">${cell(e.totalKcal)}</td><td class="num"><strong>${cell(e.targetKcal)}</strong></td>
            <td class="evaluation-warn">${state}${(e.warnings || []).map(w => `<span title="${esc(w)}">${esc(w)}</span>`).join('')}</td></tr>`;
    }

    function html(result, chosen) {
        const rows = Object.entries(result.energy).map(([id, e]) => rowHtml(id, e, chosen)).join('');
        const age = result.ageYears != null
            ? `<p class="text-muted evaluation-note">Edad usada: ${result.ageYears} años (${result.ageSource === 'date_of_birth' ? 'calculada en la fecha de la evaluación' : 'ingresada'}).</p>` : '';
        return `<h4>Medidas</h4>${anthropometryHtml(result.anthropometry)}${age}
            <h4>Ecuaciones</h4>
            <div class="evaluation-table-wrap"><table class="evaluation-table">
                <thead><tr><th>Elegir una ecuación</th><th class="num">Reposo (kcal)</th><th class="num">Total (kcal)</th><th class="num">Total con objetivo (kcal)</th><th>Avisos</th></tr></thead>
                <tbody>${rows}</tbody></table></div>
            <p class="text-muted evaluation-note">${SEXLESS_NOTE} Las reglas de kcal/kg dan el total directo y no se multiplican por la actividad.</p>`;
    }

    // Lo que falta decidir o corregir antes de poder calcular
    const waitingHtml = (missing, invalid) => `<div class="empty-state"><p class="empty-state__text">${
        invalid.length ? `Revisá estos números: ${esc(invalid.join(', '))}.` : `Para calcular, completá: ${esc(missing.join(', '))}.`}</p></div>`;

    return { html, waitingHtml, fmt, missingText };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EvaluationResults;
