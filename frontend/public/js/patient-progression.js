/**
 * patient-progression.js - "Sugerencias de progresión" in the patient's Seguimiento tab: the app proposes, the
 * nutricionista decides. Apply changes every day of the plan where the exercise is; edit sets her own
 * numbers; dismiss leaves the plan as it is. Recepción gets 403 and sees no block.
 */

const PatientProgression = (function() {
    const api = (method, path, body) => State._api(method, path, body);
    const path = (patientId, rest = '') => `/api/patients/${encodeURIComponent(patientId)}/progression${rest}`;

    // Adds the block to the Seguimiento tab and loads it
    function mount(container, patientId) {
        const box = document.createElement('div');
        box.className = 'patient-overview__section patient-progression';
        box.dataset.patientId = patientId;
        container.append(box);
        box.addEventListener('click', (e) => onClick(e, box, patientId));
        box.addEventListener('submit', (e) => onSubmit(e, box, patientId));
        load(box, patientId);
    }

    async function load(box, patientId) {
        try {
            const [list, history] = await Promise.all([api('GET', path(patientId)), api('GET', path(patientId, '/history'))]);
            box.innerHTML = html(list) + historyHtml(history);
        } catch (err) {
            if (/no permite|403/i.test(err.message)) box.remove();
            else box.innerHTML = '<h4>Sugerencias de progresión</h4><p class="text-muted">No se pudieron cargar las sugerencias.</p>';
        }
    }

    const dose = (d) => DoseFormat.formatDose(d) || '—';

    // The last decisions: what was applied or edited (with the change) and what was dismissed
    function historyHtml(history) {
        if (!history.length) return '';
        const items = history.map(h => {
            const what = h.status === 'dismissed'
                ? 'descartada (la rutina no cambió)'
                : `${h.status === 'edited' ? 'editada' : 'aplicada'}: ${UI.escapeHtml(dose(h.from))} → ${UI.escapeHtml(dose(h.to))}`;
            return `<li>${UI.formatDate(String(h.decidedAt).slice(0, 10))} · <strong>${UI.escapeHtml(h.itemName)}</strong>: ${what}</li>`;
        }).join('');
        return `<h5>Decisiones recientes</h5><ul class="progression-history">${items}</ul>`;
    }

    // Apply only makes sense when the routine would change; "review" and "maintain" never change it
    const changes = (s) => s.action !== 'review' && s.action !== 'maintain' && JSON.stringify(s.to) !== JSON.stringify(s.from);

    function html(list) {
        if (!list.length) {
            return `<h4>Sugerencias de progresión</h4>
                <p class="text-muted">Sin cambios sugeridos. Hacen falta dos semanas de tildes del paciente para proponer algo.</p>`;
        }
        const items = list.map(s => `
            <article class="progression-item" data-suggestion="${UI.escapeHtml(s.id)}">
                <p><strong>${UI.escapeHtml(s.itemName)}</strong>: ${UI.escapeHtml(dose(s.from))} → <strong>${UI.escapeHtml(dose(s.to))}</strong></p>
                <p class="text-muted">${UI.escapeHtml(s.reason)}</p>
                ${s.warning ? `<p class="text-muted">${UI.escapeHtml(s.warning)}</p>` : ''}
                <div class="progression-item__actions">
                    ${changes(s) ? '<button type="button" class="btn btn--primary btn--sm" data-progression-action="apply">Aplicar</button>' : ''}
                    <button type="button" class="btn btn--secondary btn--sm" data-progression-action="edit">Editar</button>
                    <button type="button" class="btn btn--secondary btn--sm" data-progression-action="dismiss">Descartar</button>
                </div>
                <form class="progression-edit" data-progression-form hidden>
                    ${['sets', 'reps', 'weightKg', 'minutes'].map(k => `
                        <label class="portal-form__label">${({ sets: 'Series', reps: 'Repeticiones', weightKg: 'Kg', minutes: 'Minutos' })[k]}
                            <input type="number" step="${k === 'weightKg' ? '0.5' : '1'}" min="0" name="${k}" value="${UI.escapeHtml(s.to[k] ?? '')}">
                        </label>`).join('')}
                    <button type="submit" class="btn btn--primary btn--sm">Guardar mis números</button>
                </form>
            </article>`).join('');
        return `<h4>Sugerencias de progresión</h4>
            <p class="text-muted">La app sugiere; vos decidís. Aplicar cambia la rutina de todos los días donde está el ejercicio.</p>
            ${items}`;
    }

    async function onClick(e, box, patientId) {
        const button = e.target.closest('[data-progression-action]');
        if (!button) return;
        const article = button.closest('[data-suggestion]');
        const id = article.dataset.suggestion;
        const action = button.dataset.progressionAction;
        if (action === 'edit') {
            article.querySelector('[data-progression-form]').hidden = false;
            return;
        }
        if (action === 'apply' && !confirm('¿Aplicar este cambio a la rutina de todos los días donde está el ejercicio?')) return;
        if (action === 'dismiss' && !confirm('¿Descartar esta sugerencia? La rutina no cambia.')) return;
        try {
            await api('POST', path(patientId, `/${encodeURIComponent(id)}/${action === 'apply' ? 'apply' : 'dismiss'}`));
            UI.toastSuccess(action === 'apply' ? 'Cambio aplicado a la rutina' : 'Sugerencia descartada');
            await load(box, patientId);
        } catch (err) {
            UI.toastError(err.message);
        }
    }

    async function onSubmit(e, box, patientId) {
        if (!e.target.matches('[data-progression-form]')) return;
        e.preventDefault();
        const article = e.target.closest('[data-suggestion]');
        const body = {};
        for (const input of e.target.querySelectorAll('input')) {
            if (input.value !== '') body[input.name] = Number(input.value);
        }
        try {
            await api('POST', path(patientId, `/${encodeURIComponent(article.dataset.suggestion)}/edit`), body);
            UI.toastSuccess('Tus números quedaron en la rutina');
            await load(box, patientId);
        } catch (err) {
            UI.toastError(err.message);
        }
    }

    return { mount };
})();
