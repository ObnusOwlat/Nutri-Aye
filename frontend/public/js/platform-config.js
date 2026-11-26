/**
 * platform-config.js - Platform tabs "Planes" (price list in Gs, never deleted:
 * a plan is deactivated) and "Valores" (grace, trial, notices, payment methods).
 */

(function() {
    const { esc, money, api } = Platform;
    let plans = [];

    const planRow = (p) => `
        <tr class="${p.active ? '' : 'inactive'}" data-id="${esc(p.id)}">
            <td>${esc(p.name)}${p.active ? '' : ' — inactivo'}</td>
            <td>${esc(p.patientSeats)}</td>
            <td>${money(p.price, p.currency)}</td>
            <td>${esc(p.periodMonths)} ${p.periodMonths === 1 ? 'mes' : 'meses'}</td>
            <td class="actions"><button class="btn btn--secondary btn--sm" type="button" data-action="edit-plan">Editar</button></td>
        </tr>`;

    const planForm = (p = {}) => `
        <form class="form-row" data-form="plan" data-id="${esc(p.id || '')}">
            <div class="form-group"><label class="form-label">Nombre</label><input class="form-input" name="name" required value="${esc(p.name || '')}"></div>
            <div class="form-group"><label class="form-label">Pacientes con portal</label><input class="form-input" name="patientSeats" type="number" min="1" required value="${esc(p.patientSeats ?? '')}"></div>
            <div class="form-group"><label class="form-label">Precio</label><input class="form-input" name="price" type="number" min="0" required value="${esc(p.price ?? '')}"></div>
            <div class="form-group"><label class="form-label">Moneda</label><input class="form-input" name="currency" maxlength="3" value="${esc(p.currency || 'PYG')}"></div>
            <div class="form-group"><label class="form-label">Cada (meses)</label><input class="form-input" name="periodMonths" type="number" min="1" required value="${esc(p.periodMonths ?? 1)}"></div>
            <label class="users-admin__switch"><input type="checkbox" name="active" ${p.active === false ? '' : 'checked'}> Activo</label>
            <button class="btn btn--primary" type="submit">${p.id ? 'Guardar cambios' : 'Agregar plan'}</button>
        </form>`;

    async function renderPlans(box) {
        const res = await api('GET', '/plans');
        plans = res.plans || res;
        box.innerHTML = `
            <div id="plan-form">${planForm()}</div>
            <table class="users-table platform-table">
                <thead><tr><th>Plan</th><th>Pacientes</th><th>Precio</th><th>Período</th><th></th></tr></thead>
                <tbody>${plans.map(planRow).join('')}</tbody>
            </table>`;
    }

    async function clickPlans(action, el) {
        if (action !== 'edit-plan') return;
        const plan = plans.find((p) => p.id === el.closest('tr').dataset.id);
        document.getElementById('plan-form').innerHTML = planForm(plan);
    }

    async function submitPlans(name, form) {
        if (name !== 'plan') return;
        const v = Object.fromEntries(new FormData(form));
        const body = {
            name: v.name.trim(), patientSeats: Number(v.patientSeats), price: Number(v.price),
            currency: (v.currency || 'PYG').trim().toUpperCase(), periodMonths: Number(v.periodMonths),
            active: form.elements.active.checked
        };
        const id = form.dataset.id;
        await api(id ? 'PUT' : 'POST', id ? `/plans/${encodeURIComponent(id)}` : '/plans', body);
        UI.toastSuccess(id ? 'Plan actualizado' : 'Plan agregado');
        Platform.reload();
    }

    // key → label, kind (number | text | list)
    const SETTINGS = [
        ['grace_days', 'Días de gracia tras vencer', 'number'],
        ['trial_days', 'Días de prueba gratis', 'number'],
        ['trial_seats', 'Pacientes con portal en la prueba', 'number'],
        ['warn_days_before_end', 'Avisar al consultorio X días antes de vencer', 'number'],
        ['downgrade_notice_days', 'Días de aviso antes de pausar por baja de cupo', 'number'],
        ['default_currency', 'Moneda por defecto', 'text'],
        ['payment_methods', 'Métodos de pago (separados por coma)', 'list']
    ];

    function settingValue(raw, kind) {
        if (kind !== 'list') return raw ?? '';
        try { return (typeof raw === 'string' ? JSON.parse(raw) : raw || []).join(', '); } catch { return raw ?? ''; }
    }

    const settingRow = ([key, label, kind], values) => `
        <form class="form-row platform-setting" data-form="setting" data-key="${key}" data-kind="${kind}">
            <div class="form-group"><label class="form-label">${esc(label)}</label>
                <input class="form-input" name="value" ${kind === 'number' ? 'type="number" min="0"' : ''} required value="${esc(settingValue(values[key], kind))}"></div>
            <button class="btn btn--secondary btn--sm" type="submit">Guardar</button>
        </form>`;

    async function renderSettings(box) {
        const { settings } = await api('GET', '/settings');
        box.innerHTML = `<p class="text-muted">Valen para todos los consultorios. Un cambio de días de gracia no mueve a los que ya vencieron.</p>
            ${SETTINGS.map((s) => settingRow(s, settings)).join('')}`;
    }

    async function submitSettings(name, form) {
        if (name !== 'setting') return;
        const { key, kind } = form.dataset;
        const raw = form.elements.value.value.trim();
        const value = kind === 'number' ? Number(raw) : kind === 'list' ? raw.split(',').map((s) => s.trim()).filter(Boolean) : raw;
        await api('PUT', '/settings', { key, value });
        UI.toastSuccess('Valor guardado');
    }

    Platform.register('plans', { render: renderPlans, click: clickPlans, submit: submitPlans });
    Platform.register('settings', { render: renderSettings, submit: submitSettings });
})();
