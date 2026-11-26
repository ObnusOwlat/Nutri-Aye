/**
 * platform-recovery.js - Part of the consultorio ficha: the only administrator forgot their password.
 * Platform calls the phone saved at the sign-up, types it here and the server checks it; the temporary password
 * is shown once, on this screen, and is not kept anywhere.
 */

const PlatformRecovery = (function() {
    const { esc, pick, api } = Platform;

    function html({ data }) {
        const phone = pick(data.subscription || {}, 'contactPhone');
        return `
            <section>
                <h5>Administrador que olvidó su clave</h5>
                <p class="text-muted">Solo si el consultorio tiene un único administrador. Llamá al teléfono del alta${phone ? ` (<strong>${esc(phone)}</strong>)` : ''}, confirmá que es la persona y escribí acá el número al que llamaste.</p>
                <form class="form-row" data-form="reset-admin" autocomplete="off">
                    <div class="form-group"><label class="form-label" for="reset-phone">Teléfono con el que verificaste</label>
                        <input class="form-input" id="reset-phone" name="phone" type="tel" required></div>
                    <button class="btn btn--quiet-danger" type="submit">Resetear la clave</button>
                </form>
                <div id="platform-reset-result" aria-live="polite"></div>
            </section>`;
    }

    async function submit(name, form, { orgId }) {
        if (name !== 'reset-admin') return false;
        const box = document.getElementById('platform-reset-result');
        try {
            const result = await api('POST', `/orgs/${encodeURIComponent(orgId)}/reset-admin-password`, { phone: new FormData(form).get('phone') });
            form.reset();
            box.innerHTML = `
                <div class="platform-warning">
                    <p>Clave temporal de <strong>${esc(result.name)}</strong> (${esc(result.email)}):</p>
                    <p><strong class="platform-temp-password">${esc(result.temporaryPassword)}</strong></p>
                    <p class="text-muted">Se muestra una sola vez: pasásela por teléfono. Al entrar tiene que elegir una propia. Sus sesiones abiertas se cerraron.</p>
                </div>`;
        } catch (error) {
            box.textContent = '';
            UI.toastError(error.message);
        }
        return true;
    }

    return { html, submit };
})();
