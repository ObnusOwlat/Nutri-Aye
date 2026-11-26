// Patient portal, the day: navigation between days, the progress bar, meals and exercises.
// "Hoy" is the consultorio's day as the server sends it (`today`), never the phone's clock.
// A 401 is not handled here: it fires "portal:sesion-vencida" and portal.js shows the login.
(function () {
    'use strict';

    const { api, el, toast, write, pendingBody, outboxKey } = window.PortalApi;
    const { renderMeal } = window.PortalMeals;
    const app = document.getElementById('app');

    const WINDOW_DAYS = 7;
    const TICK_DAYS = 2;
    const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
    const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

    const pad = (n) => String(n).padStart(2, '0');
    const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    let today = null;        // the consultorio's day, from the server
    let section = 'comidas'; // what the screen shows: 'comidas' or 'ejercicios' (each with its own progress)
    let lastDay = null;      // the last day read: changing section does not need the server again
    let currentDate = null;  // the day on screen
    let progress = null;     // { box, text, bar, day } of the day on screen

    function shiftIso(iso, days) {
        const [y, m, d] = iso.split('-').map(Number);
        return isoOf(new Date(y, m - 1, d + days));
    }

    // Days between the day shown and today (negative = past). Computed in UTC: no DST surprises.
    const offsetFromToday = (iso) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);

    function dayLabel(iso) {
        const offset = offsetFromToday(iso);
        const [y, m, d] = iso.split('-').map(Number);
        const weekday = WEEKDAYS[new Date(y, m - 1, d).getDay()];
        const prefix = offset === 0 ? 'Hoy · ' : offset === -1 ? 'Ayer · ' : offset === 1 ? 'Mañana · ' : '';
        return `${prefix}${weekday} ${d} de ${MONTHS[m - 1]}`;
    }

    // The dose as the rest of the app writes it: "3 × 12 · 20 kg", "30 min" (dose-format.js)
    const exerciseDetail = (item) => DoseFormat.formatDose(item);

    // The picture and the steps of an exercise from the catalog (wger), folded under the name
    function exerciseHow(item) {
        if (!item.description) return null;
        return el('details', { class: 'exercise-how' },
            el('summary', { text: 'Cómo se hace' }),
            el('p', { class: 'pre-line', text: item.description })
        );
    }

    // What is still waiting to reach the server shows as the patient set it, marked "pendiente de enviar"
    function applyPending(day) {
        for (const item of day.exercises) {
            const body = pendingBody(outboxKey.exercise(day.date, item.id));
            item.pending = !!body;
            if (!body) continue;
            item.done = body.done;
            item.effort = body.effort ?? null;
        }
        for (const meal of day.meals) {
            const body = pendingBody(outboxKey.meal(day.date, meal.mealType));
            meal.pending = !!body;
            if (!body) continue;
            meal.check = body.status ? { status: body.status, note: body.note || null } : null;
        }
    }

    // How it went, after ticking: easy, fine, or hard. Optional: no answer counts as "justo" for the nutricionista.
    const EFFORTS = [['easy', 'Fácil'], ['ok', 'Justo'], ['hard', 'Me costó']];
    function effortRow(item, date, editable, pendingTag) {
        const row = el('div', { class: 'effort-row', role: 'group', 'aria-label': `¿Cómo te fue con ${item.name}?`, hidden: !item.done });
        const choose = async (value) => {
            for (const b of row.querySelectorAll('button')) b.disabled = true;
            try {
                const result = await write(outboxKey.exercise(date, item.id), '/portal-api/checks',
                    { date, itemId: item.id, done: true, effort: value });
                if (!result.superseded) {  // a newer write for this exercise paints it
                    item.effort = value;
                    item.pending = result.pending;
                    pendingTag.hidden = !result.pending;
                    for (const b of row.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.effort === value));
                }
            } catch (err) {
                toast(err.message);
            } finally {
                for (const b of row.querySelectorAll('button')) b.disabled = !editable;
            }
        };
        for (const [value, label] of EFFORTS) {
            row.append(el('button', {
                type: 'button', class: 'effort-btn', 'data-effort': value, 'aria-pressed': String(item.effort === value),
                disabled: !editable, text: label, onClick: () => choose(value)
            }));
        }
        return row;
    }

    function renderExercise(item, { editable, date }) {
        const pendingTag = el('span', { class: 'tag-pending', hidden: !item.pending, text: 'Pendiente de enviar' });
        const effort = effortRow(item, date, editable, pendingTag);
        const box = el('input', {
            type: 'checkbox', checked: item.done, disabled: !editable,
            'aria-describedby': `d-${item.id}`
        });
        box.addEventListener('change', async () => {
            const done = box.checked;
            box.disabled = true;
            try {
                const result = await write(outboxKey.exercise(date, item.id), '/portal-api/checks', { date, itemId: item.id, done });
                if (!result.superseded) {  // a newer tap on this exercise paints it
                    item.done = done;
                    item.pending = result.pending;
                    pendingTag.hidden = !result.pending;
                    if (!done) item.effort = null;
                    effort.hidden = !done;
                    for (const b of effort.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.effort === item.effort));
                    paintProgress();
                }
            } catch (err) {
                box.checked = !done;
                toast(err.message);
            } finally {
                box.disabled = !editable;
            }
        });
        return el('li', { class: 'exercise' },
            el('label', { class: 'check' },
                box,
                el('span', { class: 'check-text' },
                    el('span', { class: 'check-name', text: item.name }),
                    item.isNew ? el('span', { class: 'tag-new', text: 'Nuevo' }) : null,
                    pendingTag,
                    el('span', { class: 'muted', id: `d-${item.id}`, text: exerciseDetail(item) })
                )
            ),
            effort,
            exerciseHow(item)
        );
    }

    // "Marcaste 3 de 5 comidas" (or de ejercicios) and its bar: only the section on screen
    function paintProgress() {
        if (!progress) return;
        const { day, box, text, bar } = progress;
        const items = section === 'comidas' ? day.meals : day.exercises;
        const doneCount = section === 'comidas' ? items.filter(m => m.check).length : items.filter(e => e.done).length;
        const noun = section === 'comidas' ? 'comidas' : 'ejercicios';
        box.hidden = items.length === 0;
        text.textContent = `Marcaste ${doneCount} de ${items.length} ${noun}`;
        bar.max = items.length;
        bar.value = doneCount;
    }

    // "Terminar" ticked these exercises on the server: the header and the bar of the day on screen count them now,
    // without reading the day again. Only if that day is the one shown (the patient may have moved to another).
    function markDone(date, ids) {
        if (!lastDay || lastDay.date !== date) return;
        for (const item of lastDay.exercises) {
            if (ids.includes(item.id)) { item.done = true; item.pending = false; }
        }
        paintProgress();
    }

    function progressBox() {
        const text = el('p', { class: 'progress-text', id: 'progress-text' });
        const bar = el('progress', { class: 'progress-bar', 'aria-labelledby': 'progress-text' });
        const box = el('section', { class: 'progress-box' }, text, bar);
        return { box, text, bar };
    }

    function renderDay(day) {
        lastDay = day;
        applyPending(day);
        const offset = offsetFromToday(day.date);
        const editable = day.canTick;
        const prev = el('button', {
            type: 'button', class: 'nav-btn', 'aria-label': 'Día anterior',
            disabled: offset <= -WINDOW_DAYS, text: '‹',
            onClick: () => show(shiftIso(day.date, -1))
        });
        const next = el('button', {
            type: 'button', class: 'nav-btn', 'aria-label': 'Día siguiente',
            disabled: offset >= WINDOW_DAYS, text: '›',
            onClick: () => show(shiftIso(day.date, 1))
        });

        const meals = day.meals.length
            ? day.meals.map(meal => renderMeal(meal, day, paintProgress))
            : [el('p', { class: 'card muted', text: 'No hay comidas cargadas para este día.' })];

        const exercises = day.exercises.length
            ? el('ul', { class: 'exercises' }, ...day.exercises.map(item => renderExercise(item, { editable, date: day.date })))
            : el('p', { class: 'card muted', text: 'No hay ejercicios para este día.' });

        const notice = editable ? null : el('p', {
            class: 'muted small',
            text: `Podés marcar hoy y los ${TICK_DAYS} días anteriores.`
        });
        // Ejercicios: the training entry (or the session in progress) goes in this slot, filled after the render
        const workoutSlot = el('div', { class: 'workout-slot' });
        // 3c: the week of the cycle; before the cycle starts, the date it starts on (the week shown is the first one)
        const cycleNote = day.cycle?.startsOn
            ? el('p', { class: 'card muted', text: `Tu plan empieza el ${day.cycle.startsOn.split('-').reverse().join('/')}.` })
            : (day.cycle?.weeks > 1 ? el('p', { class: 'muted small', text: `Semana ${day.cycle.week} de ${day.cycle.weeks}` }) : null);
        // No notice, no node: an empty slot would reach the page as the text "null"
        const cycleBlock = cycleNote ? [cycleNote] : [];
        const sectionBlock = section === 'comidas'
            ? [el('h2', { text: 'Comidas' }), ...cycleBlock, el('div', { class: 'meals' }, ...meals)]
            : [el('h2', { text: 'Ejercicios' }), ...cycleBlock, workoutSlot, exercises];

        progress = { day, ...progressBox() };
        app.replaceChildren(
            el('section', { class: 'day-head' },
                el('div', { class: 'greeting' },
                    day.logo ? el('img', { class: 'logo', src: day.logo, alt: '' }) : null,
                    el('h1', { text: `Hola, ${day.patientFirstName}` }),
                    el('p', { class: 'muted', text: day.orgName })
                ),
                el('nav', { class: 'day-nav', 'aria-label': 'Cambiar de día' },
                    prev,
                    el('p', { class: 'day-label', text: dayLabel(day.date) }),
                    next
                )
            ),
            progress.box,
            ...sectionBlock,
            ...(notice ? [notice] : [])
        );
        paintProgress();
        if (section === 'ejercicios') window.PortalWorkout.attach({ day, slot: workoutSlot, list: exercises });
    }

    function showLoading() {
        app.replaceChildren(el('p', { class: 'muted', text: 'Cargando…' }));
    }

    function renderFailure() {
        app.replaceChildren(
            el('section', { class: 'card' },
                el('p', { class: 'alert', role: 'alert', text: 'No pudimos cargar tu plan. Tocá Reintentar cuando tengas señal.' }),
                el('button', { type: 'button', class: 'btn btn-primary', onClick: () => show(currentDate), text: 'Reintentar' })
            )
        );
    }

    // Shows a day (default: today). Dates outside the window are ignored.
    async function show(date) {
        if (date && Math.abs(offsetFromToday(date)) > WINDOW_DAYS) return;
        currentDate = date;
        showLoading();
        let day;
        try {
            day = await api(`/portal-api/today${date ? `?date=${encodeURIComponent(date)}` : ''}`);
        } catch (err) {
            if (err.status === 401) return document.dispatchEvent(new Event('portal:sesion-vencida'));
            return renderFailure();
        }
        today = day.today;
        currentDate = day.date;
        renderDay(day);
        window.scrollTo(0, 0);
    }

    // Changes the section on screen ('comidas' or 'ejercicios') without reading the server again
    async function setSection(name) {
        section = name;
        if (lastDay) return renderDay(lastDay);
        return show();
    }

    // The queue sent or refused something: the day is read again, so a refused tick goes back to what the server has
    // and the marks still waiting show as pending. Only while the day is on screen (not Progreso or Compras).
    async function refreshDay() {
        if (!currentDate || !app.querySelector('.day-nav')) return;
        try {
            const day = await api(`/portal-api/today?date=${encodeURIComponent(currentDate)}`);
            today = day.today;
            renderDay(day);
        } catch (err) {
            if (err.status === 401) document.dispatchEvent(new Event('portal:sesion-vencida'));
        }
    }
    document.addEventListener('portal:outbox-changed', refreshDay);

    window.PortalDay = { show, setSection, renderFailure, markDone };
})();
