/**
 * patient-portal-access.js - "Portal del paciente" block in the patient overview:
 * enable or change the Google email, deactivate, copy the link for the patient,
 * last sign-in and exercises ticked in the last 7 days.
 */

const PatientPortalAccess = (function() {
    const api = (method, path, body) => State._api(method, path, body);
    const portalUrl = () => `${location.origin}/portal/`;

    // Adds the block to the overview and loads it. Recepción gets 403 and sees no block.
    function mount(container, patientId) {
        const box = document.createElement('div');
        box.className = 'patient-overview__section patient-portal';
        box.dataset.patientId = patientId;
        container.append(box);
        box.addEventListener('click', (e) => onClick(e, box, patientId));
        box.addEventListener('submit', (e) => onSubmit(e, box, patientId));
        load(box, patientId);
    }

    async function load(box, patientId) {
        try {
            const summary = await api('GET', `/api/patients/${encodeURIComponent(patientId)}/portal`);
            const { from, to } = summary.lastWeek;
            const marks = await api('GET', `/api/patients/${encodeURIComponent(patientId)}/meal-checks?from=${from}&to=${to}`);
            box.innerHTML = html(summary, marks);
        } catch (err) {
            if (/no permite|403/i.test(err.message)) box.remove();
            else box.innerHTML = `<h4>Portal del paciente</h4><p class="text-muted">No se pudo cargar el acceso al portal.</p>`;
        }
    }

    // The "otra cosa" marks of the week, with the note the patient wrote
    function otherMealsHtml(marks) {
        const others = marks.filter(m => m.status === 'other');
        if (!others.length) return '';
        const items = others.map(m => `<li>${UI.formatDate(m.date)} · ${UI.escapeHtml(State.MEAL_LABELS[m.mealType] || m.mealType)}: ${UI.escapeHtml(m.note || 'sin nota')}</li>`).join('');
        return `<p class="text-muted">Comió otra cosa, según el paciente:</p><ul class="portal-notes">${items}</ul>`;
    }

    // Why the access is closed, in words the nutricionista can act on (the platform's 409 and 403 included)
    const PAUSE_TEXT = {
        quota: 'Pausado por cupo: el plan no tiene más licencias. Se reactiva solo si el plan crece o si liberás un lugar.',
        manual: 'Pausado por vos. No entra hasta que lo reactives.'
    };
    // Shown in the toast when the server refuses a seat or the subscription is over
    function explain(err) {
        if (err.status === 409) return `No hay lugar en tu plan: ${err.message}. Pausá a otro paciente o pedí un plan con más licencias.`;
        if (err.status === 403) return `${err.message}. Mientras esté vencido, el portal de tus pacientes no abre.`;
        return err.message;
    }

    function html({ access, lastWeek }, marks) {
        const enabled = !!access?.enabled;
        const paused = !!access?.paused;
        const lastLogin = access?.lastLoginAt ? UI.formatDateTime(access.lastLoginAt) : 'todavía no ingresó';
        const status = !enabled
            ? '<p class="text-muted">Todavía no tiene acceso. Cargá el email de Google con el que entra y tocá "Habilitar".</p>'
            : `<p>Entra con <strong>${UI.escapeHtml(access.googleEmail)}</strong>${access.linked ? '' : ' <small>(aún no ingresó)</small>'}</p>
               <p class="text-muted">Último ingreso: ${UI.escapeHtml(lastLogin)}</p>
               <p class="text-muted">Entra con: Google${access.hasPassword ? ` · clave (desde ${UI.escapeHtml(UI.formatDate(access.passwordSetAt))})` : ''}. La clave la elige el paciente: no se ve ni se cambia desde acá.</p>
               ${paused ? `<p class="alert" role="status">${UI.escapeHtml(PAUSE_TEXT[access.paused] || 'Pausado')}</p>` : ''}
               <p>Ejercicios cumplidos últimos 7 días: <strong>${lastWeek.done}/${lastWeek.total}</strong></p>
               <p>Comidas cumplidas últimos 7 días: <strong>${lastWeek.meals.done}/${lastWeek.meals.total}</strong></p>
               ${otherMealsHtml(marks)}`;
        return `
            <h4>Portal del paciente</h4>
            ${status}
            <form class="portal-form" data-portal-form>
                <label class="portal-form__label">Email de Google
                    <input type="email" name="googleEmail" required maxlength="200"
                        value="${UI.escapeHtml(access?.googleEmail || '')}" placeholder="paciente@gmail.com">
                </label>
                <div class="portal-form__actions">
                    <button type="submit" class="btn btn--primary btn--sm">${enabled ? 'Guardar email' : 'Habilitar'}</button>
                    ${enabled ? `
                        <button type="button" class="btn btn--secondary btn--sm" data-portal-action="copy">Copiar enlace</button>
                        ${paused
                            ? '<button type="button" class="btn btn--secondary btn--sm" data-portal-action="reactivate">Reactivar</button>'
                            : '<button type="button" class="btn btn--secondary btn--sm" data-portal-action="pause">Pausar</button>'}
                        <button type="button" class="btn btn--secondary btn--sm" data-portal-action="disable">Desactivar</button>
                    ` : ''}
                </div>
            </form>
        `;
    }

    async function onSubmit(e, box, patientId) {
        if (!e.target.matches('[data-portal-form]')) return;
        e.preventDefault();
        const googleEmail = new FormData(e.target).get('googleEmail').trim();
        try {
            await api('PUT', `/api/patients/${encodeURIComponent(patientId)}/portal`, { googleEmail });
            UI.toastSuccess('Acceso al portal guardado');
            await load(box, patientId);
        } catch (err) {
            UI.toastError(explain(err));
        }
    }

    async function onClick(e, box, patientId) {
        const action = e.target.closest('[data-portal-action]')?.dataset.portalAction;
        if (!action) return;
        if (action === 'copy') return copyLink();
        if (action === 'pause' || action === 'reactivate') {
            const pausing = action === 'pause';
            if (pausing && !confirm('¿Pausar el acceso al portal? El paciente no entra hasta que lo reactives. No se borra nada.')) return;
            try {
                await api('POST', `/api/patients/${encodeURIComponent(patientId)}/portal/${action === 'pause' ? 'pause' : 'reactivate'}`);
                UI.toastSuccess(pausing ? 'Acceso pausado' : 'Acceso reactivado');
                await load(box, patientId);
            } catch (err) {
                UI.toastError(explain(err));
            }
            return;
        }
        if (action === 'disable') {
            if (!confirm('¿Desactivar el acceso al portal? El paciente deja de ver su plan; podés volver a habilitarlo.')) return;
            try {
                await api('DELETE', `/api/patients/${encodeURIComponent(patientId)}/portal`);
                UI.toastSuccess('Acceso al portal desactivado');
                await load(box, patientId);
            } catch (err) {
                UI.toastError(explain(err));
            }
        }
    }

    async function copyLink() {
        try {
            await navigator.clipboard.writeText(portalUrl());
            UI.toastSuccess('Enlace copiado: mandáselo al paciente');
        } catch {
            UI.toastError(`Copiá este enlace: ${portalUrl()}`);
        }
    }

    return { mount };
})();
