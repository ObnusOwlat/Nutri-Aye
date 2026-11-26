// Patient portal, "Compras": the week's shopping list of the plan, grouped as the printed one.
// The ticks ("ya lo compré") stay on this phone only, under a key that names the access and the week.
// If the browser refuses storage the list still works; the ticks just do not stick.
(function () {
    'use strict';

    const { api, el, reportError, focusTitle } = window.PortalApi;
    const app = document.getElementById('app');

    const KEY_PREFIX = 'na:shop:';
    let thisWeek = null; // the Monday of this week, as the server says it (set by the first read)

    const readTicks = (key) => {
        try { return new Set(JSON.parse(localStorage.getItem(key) || '[]')); } catch { return new Set(); }
    };
    const writeTicks = (key, ticks) => {
        try { localStorage.setItem(key, JSON.stringify([...ticks])); } catch { /* the browser refused storage */ }
    };

    // Grams as the print writes them: "1,5 kg" or "300 g"
    const amountOf = (grams) => (grams >= 1000 ? `${(grams / 1000).toFixed(1).replace('.', ',')} kg` : `${Math.round(grams)} g`);

    // "2 × 1 kg": the same calculation as the print (ShoppingList.packText), with a comma
    const packOf = (pack) => (pack ? window.ShoppingList.packText(pack, (n, d) => n.toFixed(d).replace('.', ',')) : null);

    function itemRow(item, key, ticks) {
        const id = `${item.name}|${item.brand || ''}`;
        const box = el('input', { type: 'checkbox', checked: ticks.has(id) });
        box.addEventListener('change', () => {
            if (box.checked) ticks.add(id); else ticks.delete(id);
            writeTicks(key, ticks);
        });
        const pack = packOf(item.pack);
        return el('li', { class: 'shop-item' },
            el('label', { class: 'check' },
                box,
                el('span', { class: 'check-text' },
                    el('span', { class: 'check-name', text: item.brand ? `${item.brand} · ${item.name}` : item.name }),
                    el('span', { class: 'muted', text: pack ? `${pack} (${amountOf(item.grams)})` : amountOf(item.grams) })
                )
            )
        );
    }

    async function show(week) {
        app.replaceChildren(el('p', { class: 'muted', text: 'Cargando…' }));
        let list;
        try {
            list = await api(week ? `/portal-api/shopping?week=${encodeURIComponent(week)}` : '/portal-api/shopping');
        } catch (err) {
            if (err.status === 401) return document.dispatchEvent(new Event('portal:sesion-vencida'));
            return reportError(err);
        }
        if (!week) thisWeek = list.week;
        const key = list.storageKey;
        const ticks = readTicks(key);
        const empty = list.groups.length === 0;
        app.replaceChildren(
            el('h1', { class: 'screen-title', text: 'Compras de la semana' }),
            el('p', { class: 'muted small', text: 'Cantidades para toda la semana, según tu plan. Donde viene en envase, se indica cuántos comprar.' }),
            el('nav', { class: 'week-switch', 'aria-label': 'Semana' },
                el('button', { type: 'button', class: 'btn', text: 'Esta semana', onClick: () => show() }),
                el('button', { type: 'button', class: 'btn', text: 'La próxima', onClick: () => show(nextWeekOf(thisWeek)) })
            ),
            empty
                ? el('section', { class: 'card' }, el('p', { class: 'muted', text: 'Tu plan de esta semana todavía no tiene comidas.' }))
                : el('div', { class: 'shop-list' }, ...list.groups.map(group => el('section', { class: 'card' },
                    el('h2', { text: group.name }),
                    el('ul', { class: 'shop' }, ...group.items.map(item => itemRow(item, key, ticks)))
                )))
        );
        focusTitle();
    }

    // The Monday after the one given (ISO date, UTC arithmetic)
    function nextWeekOf(monday) {
        const d = new Date(`${monday}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + 7);
        return d.toISOString().slice(0, 10);
    }

    // Signing out removes the phone's ticks of this portal
    function forgetTicks() {
        try {
            for (let i = localStorage.length - 1; i >= 0; i--) {
                const k = localStorage.key(i);
                if (k && k.startsWith(KEY_PREFIX)) localStorage.removeItem(k);
            }
        } catch { /* nothing stored */ }
    }

    window.PortalShopping = { show, forgetTicks };
})();
