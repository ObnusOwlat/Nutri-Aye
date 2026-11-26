/**
 * platform-login.js - Login of the platform staff (own session, apart from the
 * consultorio's) and the "Personal" tab to add more staff.
 */

(function() {
    const { esc, api } = Platform;

    function renderLogin(root) {
        root.innerHTML = `
            <div class="platform-login">
                <form class="auth-card" data-form="login">
                    <h2>Plataforma · Nutri Aye</h2>
                    <p>Ingresá con tu cuenta de personal de plataforma.</p>
                    <div class="form-group"><label class="form-label" for="plat-email">Correo</label><input class="form-input" id="plat-email" name="email" type="email" autocomplete="username" required></div>
                    <div class="form-group"><label class="form-label" for="plat-password">Clave</label><input class="form-input" id="plat-password" name="password" type="password" autocomplete="current-password" required></div>
                    <p class="platform-login__error" id="plat-error" role="alert"></p>
                    <button class="btn btn--primary" type="submit">Entrar</button>
                </form>
            </div>`;
        root.querySelector('input')?.focus();
    }

    async function login(form) {
        const values = Object.fromEntries(new FormData(form));
        try {
            const { user, mustChangePassword } = await api('POST', '/login', { email: values.email.trim(), password: values.password });
            if (mustChangePassword) return cambiarClave(form, values.password);
            Platform.showApp(user);
        } catch (error) {
            document.getElementById('plat-error').textContent = error.message;
        }
    }

    // Clave temporal: antes de entrar hay que cambiarla (la sesión no sirve para otra cosa)
    function cambiarClave(form, claveTemporal) {
        form.innerHTML = `
            <p>Tenés que cambiar la clave temporal antes de entrar.</p>
            <div class="form-group"><label class="form-label">Clave nueva</label><input class="form-input" name="newPassword" type="password" minlength="8" required autocomplete="new-password"></div>
            <button class="btn btn--primary" type="submit">Cambiar y entrar</button>
            <p id="plat-error" class="error" role="alert"></p>`;
        form.dataset.form = 'cambiar-clave';
        form.onsubmit = async (e) => {
            e.preventDefault();
            try {
                await api('POST', '/password', { currentPassword: claveTemporal, newPassword: new FormData(form).get('newPassword') });
                UI.toastSuccess('Clave cambiada. Entrá con tu clave nueva.');
                Platform.go('login');
            } catch (error) {
                document.getElementById('plat-error').textContent = error.message;
            }
        };
    }

    Platform.register('login', { render: renderLogin, submit: (name, form) => name === 'login' && login(form) });

    const staffForm = () => `
        <p class="text-muted">Agregá a otra persona de tu equipo. Si el correo ya tiene cuenta, se usa su clave de siempre y no se cambia.</p>
        <form class="form-row" data-form="staff" autocomplete="off">
            <div class="form-group"><label class="form-label">Correo</label><input class="form-input" name="email" type="email" required></div>
            <div class="form-group"><label class="form-label">Nombre</label><input class="form-input" name="name"></div>
            <div class="form-group"><label class="form-label">Clave (8 o más)</label><input class="form-input" name="password" type="password" minlength="8" required autocomplete="new-password"></div>
            <button class="btn btn--primary" type="submit">Agregar</button>
        </form>`;

    async function submitStaff(name, form) {
        if (name !== 'staff') return;
        const v = Object.fromEntries(new FormData(form));
        await api('POST', '/staff', { email: v.email.trim(), name: v.name.trim(), password: v.password });
        UI.toastSuccess(`${v.email} ya es personal de plataforma`);
        form.reset();
    }

    Platform.register('staff', { render: (box) => { box.innerHTML = staffForm(); }, submit: submitStaff });
})();
