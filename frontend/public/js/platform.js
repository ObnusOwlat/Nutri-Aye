/**
 * platform.js - Platform page (plataforma.html). Platform staff have their own
 * login and session cookie, apart from the consultorio's: this file holds the
 * shell (tabs, login gate) and the helpers the platform-*.js views share. Each
 * view registers itself with register() and receives the clicks and submits
 * that happen inside its body.
 */

const Platform = (function() {
    const esc = (v) => UI.escapeHtml(v ?? '');
    const STATE_LABELS = {
        trial: 'Prueba gratis', active: 'Al día', grace: 'En gracia',
        paused: 'Pausado', suspended: 'Suspendido', unlimited: 'Sin límite'
    };
    const TABS = [['orgs', 'Consultorios'], ['plans', 'Planes'], ['settings', 'Valores'], ['staff', 'Personal']];
    const views = {};
    let current = { name: 'orgs', arg: null };
    let root = null;

    // The contract mixes camelCase (lists) and snake_case (table rows): read both
    const snake = (key) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
    const pick = (obj, key) => obj?.[key] ?? obj?.[snake(key)] ?? null;

    async function api(method, path, body) {
        const res = await fetch(`/platform-api${path}`, {
            method,
            headers: body ? { 'Content-Type': 'application/json' } : {},
            body: body ? JSON.stringify(body) : undefined
        });
        const json = await res.json().catch(() => ({}));
        // The session ended: back to the login (the login call itself keeps its own error)
        if (res.status === 401 && path !== '/login') showLogin();
        if (!res.ok) {
            const error = new Error(json.error || `Error ${res.status}`);
            error.code = json.code;
            error.details = json.details;
            throw error;
        }
        return json.data ?? json;
    }

    const money = (amount, currency = 'PYG') => {
        const value = Number(amount || 0).toLocaleString('es-PY');
        return currency === 'PYG' ? `${value} Gs` : `${esc(currency)} ${value}`;
    };
    // Dates travel as YYYY-MM-DD: formatted by hand so the time zone never shifts the day
    const day = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
    const badge = (state) => `<span class="platform-badge platform-badge--${esc(state)}">${esc(STATE_LABELS[state] || state || '—')}</span>`;
    const quota = (used, seats) => {
        if (seats == null) return `${esc(used)} en uso`;
        const full = used >= seats;
        return `<span class="platform-quota${full ? ' platform-quota--full' : ''}">${esc(used)} de ${esc(seats)}</span>`;
    };

    function register(name, view) { views[name] = view; }

    const shell = (user) => `
        <header class="platform__header">
            <strong>Plataforma · Nutri Aye</strong>
            <span class="text-muted">${esc(user.name)}</span>
            <button class="btn btn--secondary btn--sm" type="button" data-action="logout">Salir</button>
        </header>
        <nav class="platform__tabs">
            ${TABS.map(([id, label]) => `<button class="platform__tab" type="button" data-go="${id}">${label}</button>`).join('')}
        </nav>
        <div class="platform__body" id="platform-body"><p class="text-muted">Cargando...</p></div>`;

    function showLogin() {
        current = { name: 'login', arg: null };
        views.login.render(root);
    }

    function showApp(user) {
        root.innerHTML = shell(user);
        go('orgs');
    }

    async function go(name, arg = null) {
        // The login is the whole page, not a tab of the shell: it has no #platform-body
        if (name === 'login') return showLogin();
        current = { name, arg };
        const box = document.getElementById('platform-body');
        if (!box) return;
        const tab = name === 'detail' ? 'orgs' : name;
        document.querySelectorAll('.platform__tab').forEach((b) => b.classList.toggle('active', b.dataset.go === tab));
        box.innerHTML = '<p class="text-muted">Cargando...</p>';
        try {
            await views[name].render(box, arg);
        } catch (error) {
            box.innerHTML = `<p class="text-muted">${esc(error.message)}</p>`;
        }
    }

    const reload = () => go(current.name, current.arg);

    function bind() {
        root.addEventListener('click', async (e) => {
            const nav = e.target.closest('[data-go]');
            if (nav) return go(nav.dataset.go, nav.dataset.arg || null);
            const el = e.target.closest('[data-action]');
            if (el?.dataset.action === 'logout') {
                await api('POST', '/logout', {}).catch(() => {});
                return showLogin();
            }
            if (!el || !views[current.name]?.click) return;
            try { await views[current.name].click(el.dataset.action, el); } catch (error) { UI.toastError(error.message); }
        });
        // Selects react on change, not on click
        root.addEventListener('change', async (e) => {
            const action = e.target.dataset.change;
            if (!action || !views[current.name]?.click) return;
            try { await views[current.name].click(action, e.target); } catch (error) { UI.toastError(error.message); }
        });
        root.addEventListener('submit', async (e) => {
            const name = e.target.dataset.form;
            if (!name || !views[current.name]?.submit) return;
            e.preventDefault();
            try { await views[current.name].submit(name, e.target); } catch (error) { UI.toastError(error.message); }
        });
    }

    async function mount(element) {
        root = element;
        bind();
        try {
            const { user } = await api('GET', '/me');
            showApp(user);
        } catch { showLogin(); }
    }

    return { mount, showApp, register, go, reload, api, esc, pick, money, day, badge, quota, STATE_LABELS };
})();
