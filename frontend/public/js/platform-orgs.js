/**
 * platform-orgs.js - Platform tab "Consultorios": every consultorio with its
 * state and seat usage, plus the form to create one with a free trial.
 */

(function() {
    const { esc, day, badge, quota, api } = Platform;

    function endOf(org) {
        if (org.state === 'trial') return day(org.trialEndsAt);
        if (org.state === 'grace') return `gracia hasta ${day(org.graceUntil)}`;
        return day(org.currentPeriodEnd);
    }

    function row(org) {
        const pending = org.pendingSeats != null
            ? `<span class="platform-note">baja a ${esc(org.pendingSeats)} el ${esc(day(org.pendingFrom))}</span>` : '';
        return `
            <tr class="platform-row" data-go="detail" data-arg="${esc(org.orgId)}">
                <td><strong>${esc(org.name)}</strong></td>
                <td>${esc(org.planName || 'Sin plan')}</td>
                <td>${quota(org.used, org.seats)} ${pending}</td>
                <td>${badge(org.state)}</td>
                <td>${esc(endOf(org))}</td>
            </tr>`;
    }

    const newForm = () => `
        <details class="platform-new">
            <summary class="btn btn--primary btn--sm">+ Nuevo consultorio</summary>
            <form class="form-row" data-form="new-org">
                <div class="form-group"><label class="form-label">Nombre</label><input class="form-input" name="name" required></div>
                <div class="form-group"><label class="form-label">Correo de contacto</label><input class="form-input" name="contactEmail" type="email" required></div>
                <div class="form-group"><label class="form-label">Teléfono</label><input class="form-input" name="contactPhone" required></div>
                <label class="users-admin__switch"><input type="checkbox" name="startTrial" checked> Empezar con prueba gratis</label>
                <button class="btn btn--primary" type="submit">Crear</button>
            </form>
        </details>`;

    async function render(box) {
        const { orgs } = await api('GET', '/orgs');
        box.innerHTML = `
            ${newForm()}
            ${orgs.length ? `
            <table class="users-table platform-table">
                <thead><tr><th>Consultorio</th><th>Plan</th><th>Cupo</th><th>Estado</th><th>Vence</th></tr></thead>
                <tbody>${orgs.map(row).join('')}</tbody>
            </table>` : '<p class="text-muted">Todavía no hay consultorios.</p>'}`;
    }

    // Shown once: the contact enters with this password, or with Google using the same email
    function showTemporaryPassword(created) {
        UI.openModal({
            title: 'Clave del administrador',
            content: `<p>Pasale esta clave a <strong>${esc(created.adminEmail)}</strong>, administrador del consultorio. Se muestra una sola vez y tendrá que cambiarla al entrar.</p>
                      <div class="temp-password">${esc(created.temporaryPassword)}</div>
                      <p class="text-muted">También puede entrar con Google usando ese mismo correo.</p>`,
            confirmText: 'Listo',
            onConfirm: () => { Platform.go('detail', created.orgId); return true; }
        });
    }

    async function submit(name, form) {
        if (name !== 'new-org') return;
        const values = Object.fromEntries(new FormData(form));
        const base = {
            name: values.name.trim(),
            contactEmail: values.contactEmail.trim(),
            contactPhone: values.contactPhone.trim(),
            startTrial: form.elements.startTrial.checked
        };
        // Un correo que ya tiene cuenta no se agrega en silencio: se muestra en qué consultorios está y se confirma
        const enviar = async (confirmarCuenta) => {
            try {
                const created = await api('POST', '/orgs', { ...base, confirmarCuenta });
                UI.toastSuccess(created.trialEndsAt
                    ? `Consultorio creado. Prueba gratis hasta el ${day(created.trialEndsAt)}`
                    : 'Consultorio creado');
                if (created.temporaryPassword) showTemporaryPassword(created);
                else Platform.go('detail', created.orgId);
            } catch (error) {
                if (error.code !== 'CUENTA_EXISTENTE' || confirmarCuenta) throw error;
                const lista = (error.details?.consultorios || []).map(esc).join(', ') || 'ningún consultorio';
                UI.confirm(`${esc(base.contactEmail)} ya tiene una cuenta (está en: ${lista}). ¿La agregás como admin de este consultorio? Si nunca completó su clave temporal, se le genera una nueva y se cierran sus sesiones.`,
                    () => enviar(true));
            }
        };
        await enviar(false);
    }

    Platform.register('orgs', { render, submit });
})();
