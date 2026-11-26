/**
 * account.js - "Mi cuenta" (from the user menu): shows the Google link and the
 * switch that lets the user keep or drop the password login.
 */
const Account = (function () {
    'use strict';

    async function setPasswordLogin(enabled) {
        const res = await fetch('/api/auth/password-login', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled })
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || `Error ${res.status}`);
    }

    function open(me) {
        const { googleLinked, passwordLogin, email, name } = me.user;
        const esc = Auth.esc;
        UI.openModal({
            title: 'Mi cuenta',
            content: `<p><strong>${esc(name)}</strong><br><small>${esc(email)}</small></p>
                <p>Google: ${googleLinked
                    ? `vinculado a ${esc(email)}`
                    : 'no vinculado. Se vincula en tu primer ingreso con «Continuar con Google».'}</p>
                <label class="users-admin__switch"><input type="checkbox" id="account-password-login" ${passwordLogin ? 'checked' : ''} ${googleLinked ? '' : 'disabled'}> Entrar también con contraseña</label>
                <p class="muted small">${googleLinked
                    ? 'Si la apagás, solo vas a poder entrar con Google.'
                    : 'Para apagar la contraseña primero tenés que vincular Google.'}</p>`,
            confirmText: 'Listo',
            onConfirm: () => true
        });
        document.getElementById('account-password-login')?.addEventListener('change', async (e) => {
            const enabled = e.target.checked;
            try {
                await setPasswordLogin(enabled);
                me.user.passwordLogin = enabled;
                UI.toastSuccess(enabled ? 'Entrás también con contraseña' : 'Ahora entrás solo con Google');
            } catch (error) {
                e.target.checked = !enabled;
                UI.toastError(error.message);
            }
        });
    }

    return { open };
})();
