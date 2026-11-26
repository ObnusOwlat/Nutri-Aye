/**
 * patient-evaluation.js - Pestaña "Evaluación" de la ficha: formulario precargado, resultado en vivo (previsualizar, sin
 * guardar), elegir una ecuación y guardar, e historial con desactivar. Ojo: guardar sí actualiza las metas del paciente (la energía sale de la ecuación elegida).
 * Recepción no ve la pestaña (css/auth.css); el servidor igual le niega escribir.
 */
const PatientEvaluation = (function() {
    const api = (method, path, body) => State._api(method, path, body);
    const base = (patientId) => `/api/patients/${encodeURIComponent(patientId)}/evaluations`;
    const DEBOUNCE_MS = 300;

    function render(patientId, element) {
        if (!patientId || !element) return;
        const values = EvaluationForm.prefill(State.getPatient(patientId), State.getPatientMetrics(patientId), CivilDate.today());
        element.innerHTML = `<section class="evaluation">
            <form class="evaluation__form" autocomplete="off" novalidate>${EvaluationForm.html(values)}</form>
            <div class="evaluation__results" aria-live="polite"></div>
            <div class="evaluation__save"><button type="button" class="btn btn--primary" data-evaluation="save" disabled>Guardar evaluación</button>
                <span class="text-muted" data-evaluation="save-hint">Elegí una ecuación para guardar.</span></div>
            <div class="evaluation__history"></div></section>`;
        const box = element.querySelector('.evaluation');
        const state = { patientId, chosen: null, sequence: 0, timer: null, last: null };
        box.addEventListener('input', (e) => { if (e.target.name !== 'equation') schedule(box, state); });
        box.addEventListener('change', (e) => {
            if (e.target.name === 'equation') { state.chosen = e.target.value; refreshSave(box, state); markChosen(box, state); }
            else schedule(box, state);
        });
        box.addEventListener('click', (e) => onClick(e, box, state));
        preview(box, state);
        loadHistory(box, state);
    }

    function schedule(box, state) {
        clearTimeout(state.timer);
        state.timer = setTimeout(() => preview(box, state), DEBOUNCE_MS);
    }

    // Calcula con lo que dice el formulario. Una respuesta vieja nunca pisa a una más nueva (sequence)
    async function preview(box, state) {
        const target = box.querySelector('.evaluation__results');
        const { input, missing, invalid } = EvaluationForm.toInput(EvaluationForm.read(box.querySelector('form')));
        const ticket = ++state.sequence;
        if (missing.length || invalid.length) {
            state.last = null; state.chosen = null;
            target.innerHTML = EvaluationResults.waitingHtml(missing, invalid);
            return refreshSave(box, state);
        }
        try {
            const result = await api('POST', `${base(state.patientId)}/preview`, input);
            if (ticket !== state.sequence) return;
            state.last = { input, result };
            if (state.chosen && result.energy[state.chosen]?.status !== 'ok') state.chosen = null; // la elegida ya no sirve con estos datos
            target.innerHTML = EvaluationResults.html(result, state.chosen);
        } catch (err) {
            if (ticket !== state.sequence) return;
            state.last = null; state.chosen = null;
            target.innerHTML = `<div class="empty-state"><p class="empty-state__text">${UI.escapeHtml(err.message)}</p></div>`;
        }
        refreshSave(box, state);
    }

    function markChosen(box, state) {
        box.querySelectorAll('.evaluation-table tbody tr').forEach(tr => {
            tr.classList.toggle('evaluation-row--chosen', tr.querySelector('input')?.value === state.chosen);
        });
    }

    function refreshSave(box, state) {
        const button = box.querySelector('[data-evaluation="save"]');
        const ready = !!(state.last && state.chosen);
        button.disabled = !ready;
        box.querySelector('[data-evaluation="save-hint"]').textContent = ready
            ? `Se guarda con ${state.last.result.energy[state.chosen].name}.` : 'Elegí una ecuación para guardar.';
    }

    async function save(box, state) {
        if (!state.last || !state.chosen) return;
        if (!DateField.validate(box)) return;
        const button = box.querySelector('[data-evaluation="save"]');
        button.disabled = true;
        try {
            await api('POST', base(state.patientId), { ...state.last.input, selectedEquation: state.chosen });
            State.noteRecordDate(state.patientId, state.last.input.evaluationDate);
            UI.toastSuccess('Evaluación guardada');
            await loadHistory(box, state);
        } catch (err) {
            UI.toastError(err.message);
        }
        refreshSave(box, state);
    }

    async function loadHistory(box, state) {
        const target = box.querySelector('.evaluation__history');
        try {
            target.innerHTML = historyHtml(await api('GET', base(state.patientId)));
        } catch (err) {
            target.innerHTML = '<h4>Evaluaciones guardadas</h4><p class="text-muted">No se pudo cargar el historial.</p>';
        }
    }

    function historyHtml(list) {
        if (!list.length) return '<h4>Evaluaciones guardadas</h4><p class="text-muted">Todavía no hay evaluaciones guardadas.</p>';
        const rows = list.map(e => `<tr>
            <td>${UI.formatDate(e.evaluationDate)}</td>
            <td><strong>${UI.escapeHtml(e.equationName)}</strong><small class="text-muted">${UI.escapeHtml(e.equationVersion)}</small></td>
            <td class="num"><strong>${EvaluationResults.fmt(e.targetKcal)}</strong> kcal</td>
            <td>${UI.escapeHtml(e.confirmedByName || '—')}</td>
            <td><button type="button" class="btn btn--quiet-danger btn--sm" data-evaluation="deactivate" data-id="${UI.escapeHtml(e.id)}">Desactivar</button></td></tr>`).join('');
        return `<h4>Evaluaciones guardadas</h4><div class="evaluation-table-wrap"><table class="evaluation-table evaluation-table--history">
            <thead><tr><th>Fecha</th><th>Ecuación elegida</th><th class="num">Objetivo</th><th>Confirmó</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
    }

    function onClick(e, box, state) {
        const action = e.target.closest('[data-evaluation]')?.dataset.evaluation;
        if (action === 'save') save(box, state);
        if (action === 'deactivate') {
            const id = e.target.closest('[data-id]').dataset.id;
            UI.confirmDanger('¿Desactivar esta evaluación? Queda guardada, pero deja de mostrarse.', async () => {
                try { await api('DELETE', `${base(state.patientId)}/${encodeURIComponent(id)}`); await loadHistory(box, state); }
                catch (err) { UI.toastError(err.message); }
            });
        }
    }

    return { render };
})();
