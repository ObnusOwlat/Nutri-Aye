// Patient portal, "Mi progreso": the water of the day, today's weight and waist, and the weight curve of 30 days.
// Each water amount keeps one id until the server answers, so a retry after a lost answer counts once.
// "Deshacer" is a stack kept by the server: it takes back the newest tap still applied. The screen only shows
// what the server answers, so a reload shows the same stack. A screen left open past midnight is reloaded.
(function () {
    'use strict';

    const { api, el, toast, reportError } = window.PortalApi;
    const app = document.getElementById('app');
    const SHOWN_DAYS = 30;
    const WATER_TAPS = [250, 500];

    let data = null;               // the last read: `today` is the server's day
    let loadedDay = null;          // the phone's date when the screen was read: a different one means midnight passed
    const pendingIds = new Map();  // amount (or 'undo') -> id, kept while there is no answer

    const idFor = (key) => {
        if (!pendingIds.has(key)) pendingIds.set(key, `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
        return pendingIds.get(key);
    };

    const localToday = () => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };

    // ISO date n days from iso (UTC arithmetic: no DST surprises)
    function shiftIso(iso, n) {
        const d = new Date(`${iso}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + n);
        return d.toISOString().slice(0, 10);
    }

    const kg = (value) => value.toFixed(1).replace('.', ',');

    // Water: the total of the day against the goal, the taps, and undo. Every answer of the server sets the
    // total and what the next undo takes back: nothing is remembered on the phone.
    function waterCard() {
        const todayWater = data.water.find(w => w.date === data.today)?.ml ?? 0;
        const goal = data.waterTarget;
        const total = el('p', { class: 'progress-text', 'aria-live': 'polite', text: '' });
        const bar = goal ? el('progress', { class: 'progress-bar', max: goal, 'aria-label': 'Agua del día' }) : null;
        const buttons = el('div', { class: 'water-buttons' });
        const undoButton = el('button', { type: 'button', class: 'btn water-btn', 'data-undo': '', onClick: () => undo() });
        let undoable = data.undoableMl ?? 0; // what the next undo takes back, as the server last said

        const paint = (ml, undoableMl) => {
            undoable = undoableMl;
            total.textContent = goal ? `${ml} de ${goal} ml` : `${ml} ml`;
            if (bar) bar.value = Math.min(ml, goal);
            undoButton.textContent = undoable ? `Deshacer ${undoable} ml` : 'Deshacer';
            undoButton.disabled = undoable === 0;
        };
        paint(todayWater, undoable);

        const send = async (path, body, key) => {
            if (localToday() !== loadedDay) return show();
            for (const button of buttons.querySelectorAll('button')) button.disabled = true;
            try {
                const res = await api(path, { method: 'POST', body: JSON.stringify({ date: data.today, tapId: idFor(key), ...body }) });
                pendingIds.delete(key);
                paint(res.ml, res.undoableMl);
            } catch (err) {
                // Without an answer the id stays: the same tap again is the same tap for the server
                if (err.status !== 0) pendingIds.delete(key);
                reportError(err);
            } finally {
                for (const button of buttons.querySelectorAll('button')) button.disabled = false;
                undoButton.disabled = undoable === 0;
            }
        };
        const tap = (deltaMl) => send('/portal-api/water', { deltaMl }, deltaMl);
        const undo = () => send('/portal-api/water/undo', {}, 'undo');

        for (const ml of WATER_TAPS) buttons.append(el('button', { type: 'button', class: 'btn water-btn', text: `+${ml} ml`, onClick: () => tap(ml) }));
        buttons.append(undoButton);
        return el('section', { class: 'card' },
            el('h2', { text: 'Agua de hoy' }),
            total, bar, buttons,
            goal ? null : el('p', { class: 'muted small', text: 'Tu nutricionista todavía no puso una meta de agua.' })
        );
    }

    // Read only: the weights the nutricionista recorded in the consultorio's consultations, with the shared scale
    function chartCard() {
        const from = shiftIso(data.today, -(SHOWN_DAYS - 1));
        const dayOf = (date) => Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
        const points = data.officeWeights.map(w => ({ x: dayOf(w.date), y: w.weight, date: w.date })).sort((a, b) => a.x - b.x);
        const box = el('section', { class: 'card' }, el('h2', { text: 'Tu peso, según tus consultas' }));
        if (points.length < 2) {
            box.append(el('p', { class: 'muted', text: 'Todavía no hay al menos dos pesos registrados en tus consultas.' }));
            return box;
        }
        const W = 320, H = 140, PAD = 10;
        const scale = window.WeightScale.weightScale(points.map(p => p.y));
        const sx = (x) => PAD + (x / (SHOWN_DAYS - 1)) * (W - 2 * PAD);
        const sy = (y) => H - PAD - ((y - scale.lo) / (scale.hi - scale.lo)) * (H - 2 * PAD);
        const svgNs = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNs, 'svg');
        svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', `Peso entre ${kg(scale.min)} y ${kg(scale.max)} kg`);
        svg.setAttribute('class', 'weight-chart');
        const line = document.createElementNS(svgNs, 'polyline');
        line.setAttribute('class', 'weight-line');
        line.setAttribute('points', points.map(p => `${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' '));
        svg.append(line);
        for (const p of points) {
            const dot = document.createElementNS(svgNs, 'circle');
            dot.setAttribute('class', 'weight-dot');
            dot.setAttribute('cx', sx(p.x).toFixed(1));
            dot.setAttribute('cy', sy(p.y).toFixed(1));
            dot.setAttribute('r', '3.5');
            svg.append(dot);
        }
        box.append(svg, el('p', { class: 'muted small', text: `Mínimo ${kg(scale.min)} · máximo ${kg(scale.max)} kg` }));
        return box;
    }

    async function show() {
        app.replaceChildren(el('p', { class: 'muted', text: 'Cargando…' }));
        try {
            // A range around the phone's date: the server answers with its own "today"
            const phoneToday = localToday();
            const next = await api(`/portal-api/progress?from=${shiftIso(phoneToday, -(SHOWN_DAYS - 1))}&to=${shiftIso(phoneToday, 1)}`);
            if (data?.today !== next.today) {
                pendingIds.clear();
            }
            data = next;
            loadedDay = phoneToday;
        } catch (err) {
            if (err.status === 401) return document.dispatchEvent(new Event('portal:sesion-vencida'));
            return app.replaceChildren(el('section', { class: 'card' },
                el('p', { class: 'alert', role: 'alert', text: err.status === 0 ? 'Sin conexión, probá de nuevo' : 'No pudimos cargar tu progreso. Probá de nuevo en unos minutos.' })));
        }
        const reminders = await window.PortalReminders.card();
        const records = await window.PortalRecords.card();
        app.replaceChildren(
            el('h1', { class: 'screen-title', text: 'Mi progreso' }),
            waterCard(),
            chartCard(),
            reminders,
            records
        );
        window.scrollTo(0, 0);
    }

    window.PortalProgress = { show };
})();
