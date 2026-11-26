/**
 * users-admin.js - Consultorio users (admin only). Users are never deleted:
 * they are deactivated and can be reactivated.
 */

const UsersAdmin = (function() {
    let me = null;
    const esc = (v) => Auth.esc(v);
    const roleOptions = (selected) => Object.entries(Auth.ROLE_LABELS)
        .map(([value, label]) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${label}</option>`).join('');

    async function request(method, path, body) {
        const res = await fetch(path, {
            method,
            headers: body ? { 'Content-Type': 'application/json' } : {},
            body: body ? JSON.stringify(body) : undefined
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || `Error ${res.status}`);
        return json.data;
    }

    async function open(current) {
        me = current;
        UI.openModal({
            title: 'Usuarios del consultorio',
            content: '<div id="users-admin"><p class="text-muted">Cargando...</p></div>',
            size: 'large',
            hideFooter: true,
            onOpen: bind
        });
        await refresh();
    }

    async function refresh() {
        const container = document.getElementById('users-admin');
        if (!container) return;
        try {
            const users = await request('GET', '/api/users');
            // One active administrator: if they forget their password, only platform can bring them back (H-07)
            const soleAdmin = users.filter(u => u.role === 'admin' && u.active).length === 1;
            container.innerHTML = `
                ${soleAdmin ? '<p class="users-admin__notice" role="status"><strong>Tenés un solo administrador.</strong> Si olvidás tu contraseña, solo plataforma puede recuperarla. Sumá otro administrador o vinculá tu cuenta de Google.</p>' : ''}
                <form class="form-row users-admin__new" data-form="new-user">
                    <div class="form-group"><label class="form-label">Nombre</label><input class="form-input" name="name" required></div>
                    <div class="form-group"><label class="form-label">Email</label><input class="form-input" name="email" type="email" required></div>
                    <div class="form-group"><label class="form-label">Rol</label><select class="form-select" name="role">${roleOptions('nutricionista')}</select></div>
                    <button class="btn btn--primary" type="submit">Agregar</button>
                </form>
                <table class="users-table">
                    <thead><tr><th>Nombre</th><th>Email</th><th>Rol</th><th>Google</th><th>Contraseña</th><th>Último ingreso</th><th></th></tr></thead>
                    <tbody>${users.map(row).join('')}</tbody>
                </table>`;
        } catch (error) {
            container.innerHTML = `<p class="text-muted">${esc(error.message)}</p>`;
        }
    }

    function row(user) {
        const self = user.id === me.user.id;
        const lastLogin = user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString('es-PY') : 'Nunca';
        return `
            <tr class="${user.active ? '' : 'inactive'}" data-id="${esc(user.id)}">
                <td>${esc(user.name)}${self ? ' (vos)' : ''}${user.active ? '' : ' — desactivado'}</td>
                <td>${esc(user.email)}</td>
                <td>${user.active && !self
                    ? `<select class="form-select" data-action="role">${roleOptions(user.role)}</select>`
                    : esc(Auth.ROLE_LABELS[user.role])}</td>
                <td>${user.googleLinked ? 'Vinculado' : 'No vinculado'}</td>
                <td>${self || !user.active ? (user.passwordLogin ? 'Sí' : 'No') : `<label class="users-admin__switch"><input type="checkbox" data-action="password-login" ${user.passwordLogin ? 'checked' : ''}> Entra con contraseña</label>`}</td>
                <td>${esc(lastLogin)}</td>
                <td class="actions">${self ? '' : user.active
                    ? `<button class="btn btn--secondary btn--sm" data-action="reset">Nueva contraseña</button>
                       <button class="btn btn--quiet-danger btn--sm" data-action="deactivate">Desactivar</button>`
                    : '<button class="btn btn--secondary btn--sm" data-action="reactivate">Reactivar</button>'}</td>
            </tr>`;
    }

    function showTemporaryPassword(name, password) {
        UI.openModal({
            title: 'Contraseña temporal',
            content: `<p>Pasale esta contraseña a <strong>${esc(name)}</strong>. Se muestra una sola vez y tendrá que cambiarla al entrar.</p>
                      <div class="temp-password">${esc(password)}</div>`,
            confirmText: 'Listo',
            onConfirm: () => { setTimeout(() => open(me)); return true; }
        });
    }

    function bind() {
        const container = document.getElementById('users-admin');
        container?.addEventListener('submit', async (e) => {
            if (!e.target.matches('[data-form=new-user]')) return;
            e.preventDefault();
            const values = Object.fromEntries(new FormData(e.target));
            try {
                const user = await request('POST', '/api/users', values);
                if (user.temporaryPassword) showTemporaryPassword(user.name, user.temporaryPassword);
                else { UI.toastSuccess(`${user.name} ya tenía cuenta: se agregó al consultorio`); refresh(); }
            } catch (error) { UI.toastError(error.message); }
        });

        container?.addEventListener('change', async (e) => {
            if (e.target.matches('[data-action=password-login]')) {
                const id = e.target.closest('tr').dataset.id;
                const enabled = e.target.checked;
                try {
                    await request('PUT', `/api/users/${id}/password-login`, { enabled });
                    UI.toastSuccess(enabled ? 'Entra también con contraseña' : 'Ahora entra solo con Google');
                } catch (error) {
                    // Turning it off needs Google linked first: the switch goes back to where it was
                    e.target.checked = !enabled;
                    UI.toastError(error.message);
                }
                return;
            }
            if (!e.target.matches('[data-action=role]')) return;
            const id = e.target.closest('tr').dataset.id;
            try { await request('PUT', `/api/users/${id}`, { role: e.target.value }); UI.toastSuccess('Rol actualizado'); } catch (error) { UI.toastError(error.message); }
            refresh();
        });

        container?.addEventListener('click', async (e) => {
            const action = e.target.closest('[data-action]')?.dataset.action;
            const tr = e.target.closest('tr');
            if (!tr || !['reset', 'deactivate', 'reactivate'].includes(action)) return;
            const id = tr.dataset.id;
            const name = tr.cells[0].textContent.replace(' — desactivado', '');
            try {
                if (action === 'reset') {
                    // Invalida la contraseña de una persona: se pregunta antes.
                    UI.confirmDanger(`¿Generar una contraseña nueva para ${name}? La que usa ahora deja de servir.`, async () => {
                        const { temporaryPassword } = await request('POST', `/api/users/${id}/reset-password`);
                        showTemporaryPassword(name, temporaryPassword);
                    }, 'Generar');
                    return;
                }
                if (action === 'deactivate') {
                    // Deja a la persona fuera del sistema: se pregunta antes.
                    UI.confirmDanger(`¿Desactivar a ${name}? No va a poder entrar hasta que la reactives.`, async () => {
                        await request('POST', `/api/users/${id}/deactivate`);
                        UI.toastSuccess('Usuario desactivado');
                        await refresh();
                    });
                    return;
                }
                await request('POST', `/api/users/${id}/${action}`);
                UI.toastSuccess(action === 'deactivate' ? 'Usuario desactivado' : 'Usuario reactivado');
            } catch (error) { UI.toastError(error.message); }
            refresh();
        });
    }

    return { open };
})();
