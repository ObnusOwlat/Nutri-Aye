// Patient portal, start: sign in with Google or with a password, the login screen, sign out. The day itself is in portal-day.js.
// No inline scripts (the CSP does not allow them).
(function () {
    'use strict';

    const { api, el } = window.PortalApi;
    const app = document.getElementById('app');
    const brand = document.getElementById('brand');
    const logoutButton = document.getElementById('logout');
    const mineButton = document.getElementById('mine');
    let lastSession = null;
    const tabs = document.getElementById('tabs');

    const LOGIN_ERRORS = {
        'no-habilitado': 'Tu nutricionista todavía no te habilitó el portal. Pedile que lo active con tu email de Google.',
        'otra-cuenta': 'Esa cuenta de Google no es la que tu nutricionista habilitó para vos.',
        'email-no-verificado': 'Google no confirmó tu email. Probá con otra cuenta.',
        'correo-no-verificable': 'Para entrar con este correo, tu nutricionista tiene que habilitarlo con una cuenta de Gmail o de tu empresa.',
        'sesion': 'El inicio de sesión venció. Volvé a intentarlo.',
        'google': 'No pudimos conectar con Google. Probá de nuevo en unos minutos.',
        'sin-configurar': 'El acceso con Google todavía no está configurado en este servidor.'
    };

    // Two sections: Hoy (the day) and Mi progreso. The tabs only exist with a session.
    function showView(view) {
        for (const tab of tabs.querySelectorAll('.tab')) {
            const current = tab.dataset.view === view;
            if (current) tab.setAttribute('aria-current', 'page');
            else tab.removeAttribute('aria-current');
        }
        // Comidas and Ejercicios: sections of the day with their own progress; Progreso and Compras: their screens
        const shown = view === 'progreso' ? window.PortalProgress.show()
            : view === 'compras' ? window.PortalShopping.show()
            : window.PortalDay.setSection(view);
        return shown.then(() => window.PortalApi.focusTitle());
    }

    tabs.addEventListener('click', (e) => {
        const view = e.target.closest('.tab')?.dataset.view;
        if (view) showView(view);
    });

    function renderLogin(reason) {
        logoutButton.hidden = true;
        mineButton.hidden = true;
        tabs.hidden = true;
        brand.textContent = 'Mi plan';
        app.replaceChildren(
            el('section', { class: 'card login' },
                el('h1', { text: 'Tu plan de hoy' }),
                el('p', { text: 'Entrá con tu cuenta de Google para ver tus comidas y ejercicios del día.' }),
                reason ? el('p', { class: 'alert', role: 'alert', text: LOGIN_ERRORS[reason] || 'No pudimos iniciar sesión. Probá de nuevo.' }) : null,
                el('a', { class: 'btn btn-primary', href: '/portal-api/auth/google', text: 'Continuar con Google' }),
                window.PortalClave.loginForm({ onChoose: showChoice, onDone: boot, onForgot: () => window.PortalClave.renderRequest(app, () => renderLogin()) })
            )
        );
    }

    // The same email is in more than one consultorio: after Google, the person chooses which one to enter.
    // The server lists only what that person can claim; nothing is linked until they choose.
    function renderChoice(choices) {
        logoutButton.hidden = true;
        tabs.hidden = true;
        brand.textContent = 'Mi plan';
        app.replaceChildren(
            el('section', { class: 'card login' },
                el('h1', { text: '¿A cuál consultorio entrás?' }),
                el('p', { class: 'muted', text: 'Tu email está en más de un consultorio. Elegí el que querés ver ahora; para ver el otro, volvé a entrar con Google.' }),
                ...choices.map(c => el('button', { type: 'button', class: 'btn choice', onClick: () => choose(c.accessId) },
                    el('span', { class: 'choice-org', text: c.orgName }),
                    el('span', { class: 'muted small', text: c.firstName })
                ))
            )
        );
    }

    async function choose(accessId) {
        try {
            await api('/portal-api/auth/choose', { method: 'POST', body: JSON.stringify({ accessId }) });
        } catch (err) {
            return err.status === 401 ? renderLogin('sesion') : window.PortalApi.toast(err.message);
        }
        boot();
    }

    async function showChoice() {
        try {
            const { choices } = await api('/portal-api/auth/choices');
            if (choices.length) return renderChoice(choices);
        } catch { /* the wait ended or never existed: the login says so */ }
        renderLogin('sesion');
    }

    // Paused access (licencias or the consultorio's subscription): the day is closed, sign-out still works
    function renderPaused() {
        tabs.hidden = true;
        logoutButton.hidden = false;
        mineButton.hidden = true;
        app.replaceChildren(
            el('section', { class: 'card login' },
                el('h1', { text: 'Acceso pausado' }),
                el('p', { text: 'Tu acceso al plan está pausado por ahora. Consultá con tu nutricionista.' })
            )
        );
    }
    document.addEventListener('portal:pausado', renderPaused);

    // A request that comes back 401 while the page is open: the session ended
    // The queue of the session that ended goes too: nothing of it stays on the phone
    document.addEventListener('portal:sesion-vencida', () => {
        window.PortalApi.clearOutbox();
        window.PortalApi.purgeOutboxes();
        renderLogin('sesion');
    });

    // "Mi clave": create or change the password. A first password needs a recent sign-in: if it is too old, go back to Google.
    mineButton.addEventListener('click', () => { tabs.hidden = true; window.PortalClave.renderMine(app, lastSession, boot, (message) => {
        window.PortalApi.toast(message);
        location.href = '/portal-api/auth/google';
    }); });

    logoutButton.addEventListener('click', async () => {
        // A shared phone must not keep receiving this patient's reminders after sign-out
        try { await window.PortalReminders.leavePhone(); } catch { /* the server still drops the session */ }
        window.PortalShopping.forgetTicks();
        window.PortalApi.clearOutbox();
        try { await api('/portal-api/logout', { method: 'POST' }); } catch { /* the cookie is cleared server side anyway */ }
        renderLogin();
    });

    async function boot() {
        const params = new URLSearchParams(location.search);
        const reason = params.get('error');
        if (reason || params.get('elegir')) history.replaceState(null, '', '/portal/');
        if (params.get('elegir')) return showChoice();
        const linkToken = window.PortalClave.tokenFromHash();
        if (linkToken) return window.PortalClave.renderReset(app, linkToken, () => renderLogin());
        try {
            const session = await api('/portal-api/session');
            lastSession = session;
            brand.textContent = session.orgName;
            logoutButton.hidden = false;
            mineButton.hidden = false;
            if (session.paused) return renderPaused();
            tabs.hidden = false;
            // What did not reach the server last time goes out now (the day shows it as pending until then)
            window.PortalApi.openOutbox(session.accessId);
            window.PortalApi.syncNow();
        } catch (err) {
            if (err.status === 401) {
                window.PortalApi.purgeOutboxes(); // no session: the queues of any access are not needed here
                return renderLogin(reason);
            }
            if (err.code === 'PORTAL_PAUSED') return renderPaused();
            return window.PortalDay.renderFailure();
        }
        await showView('comidas');
    }

    // The email link opened over a page that was already open (same address, new #clave=)
    window.addEventListener('hashchange', () => { if (window.PortalClave.tokenFromHash()) boot(); });

    boot();
})();
