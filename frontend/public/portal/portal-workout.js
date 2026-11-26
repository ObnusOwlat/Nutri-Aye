// Patient portal, training (P1): the entry button on Ejercicios and the session in progress (cards, the bar with the
// progress, the rest timer and "Terminar"). The server holds the session; the outbox keeps each series when there is no
// signal. Sin sesión, the day's list works as always. The timer is the pure RestTimer (rest-timer.js).
(function () {
    'use strict';

    const { api, el, toast, write, outboxKey, pendingCount, syncNow, reportError } = window.PortalApi;
    const { renderCard, number } = window.PortalWorkoutSets;

    const REST_AUTO_KEY = 'na:rest-auto';   // the switch for the automatic rest, on this phone
    const EXTRA_REST_SEC = 15;
    const DEFAULT_REST_SEC = 60;

    let loop = null;        // the one interval that paints the bar (cleared when the screen changes)
    let timerShown = null;  // { sessionId, state } the timer of the session on screen
    let timerExercise = null; // the exercise whose series was ticked last: the timer sits on it (see placeTimer)

    const uuid = () => (window.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
    const restAuto = () => {
        try { return localStorage.getItem(REST_AUTO_KEY) !== 'off'; } catch { return true; }
    };
    const saveRestAuto = (on) => {
        try { localStorage.setItem(REST_AUTO_KEY, on ? 'on' : 'off'); } catch { /* the switch lasts this visit */ }
    };
    const timerKey = (sessionId) => `na:rest:${sessionId}`;

    // The timer survives a reload of the page (sessionStorage: this session on this phone)
    function readTimer(sessionId) {
        try {
            const raw = sessionStorage.getItem(timerKey(sessionId));
            return raw ? JSON.parse(raw) : window.RestTimer.initialState();
        } catch { return window.RestTimer.initialState(); }
    }
    function writeTimer(sessionId, state) {
        try { sessionStorage.setItem(timerKey(sessionId), JSON.stringify(state)); } catch { /* the timer lives until the reload */ }
    }

    const mmss = (sec) => {
        const total = Math.ceil(sec);
        return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
    };

    // One series, saved with the outbox: what is typed, and whether it is done. The rest starts when a series is done.
    function saveSet(workout, exercise, set) {
        // The session is the one this screen belongs to (not the one active when the write arrives), and writtenAt
        // tells the server which write is the newest when a late repeat arrives after a newer one
        const body = {
            clientId: uuid(), sessionId: workout.id, writtenAt: new Date().toISOString(), itemId: exercise.id, setIndex: set.setIndex,
            reps: set.reps ?? null, weightKg: set.weightKg ?? null, minutes: set.minutes ?? null,
            done: !!set.done, effort: set.effort ?? null
        };
        return write(outboxKey.set(workout.id, exercise.id, set.setIndex), '/portal-api/workout/sets', body).then((result) => {
            if (set.done && restAuto()) {
                timerExercise = exercise.id;
                // The last series of the routine ends it: a rest would sit in a card that closes, and has nothing to rest for
                if (window.RestTimer.restAfterSet(pendingOf(workout))) startRest(workout.id, exercise.restSec || DEFAULT_REST_SEC);
                else stopRest(workout.id);
            }
            return result;
        });
    }

    // The exercises of the session with whether they still have series to do (the same list RestTimer.ownerOf reads)
    const pendingOf = (workout) => workout.exercises.map(e => ({ id: e.id, pending: e.sets.some(s => !s.done) }));

    function stopRest(sessionId) {
        timerShown = { sessionId, state: window.RestTimer.skip() };
        writeTimer(sessionId, timerShown.state);
    }

    function startRest(sessionId, sec) {
        const state = window.RestTimer.start(Date.now(), sec);
        timerShown = { sessionId, state };
        writeTimer(sessionId, state);
    }

    // Paints the bar: series done of the total, the time since it started, the timer, and the series still waiting
    function paintBar(bar, workout) {
        const all = workout.exercises.flatMap(e => e.sets);
        const doneCount = all.filter(s => s.done).length;
        bar.counter.textContent = `Entrenamiento en curso · ${doneCount} de ${all.length} series`;
        const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(workout.startedAt)) / 60000));
        bar.time.textContent = `· ${minutes} min`;
        const waiting = pendingCount();
        bar.waiting.hidden = waiting === 0;
        bar.waiting.textContent = `${waiting} pendiente${waiting === 1 ? '' : 's'} de enviar`;
        paintTimer(bar, workout);
    }

    // The timer sits inside the exercise being done, above its series, and moves to the next one as the patient advances.
    // It is the same element and the same state: moving it never restarts or loses the time. It opens its card when it arrives.
    function placeTimer(bar) {
        const owner = window.RestTimer.ownerOf(bar.cards.map(c => ({ id: c.dataset.item, pending: c.hasPending() })), timerExercise);
        const card = bar.cards.find(c => c.dataset.item === owner);
        const body = card?.querySelector('.workout-body');
        if (!body || bar.timer.parentNode === body) return;
        body.prepend(bar.timer);
        card.open = true;
    }

    function paintTimer(bar, workout) {
        const state = timerShown?.sessionId === workout.id ? timerShown.state : readTimer(workout.id);
        const running = state.endsAt !== null || state.pausedRemaining !== null;
        bar.timer.hidden = !running;
        if (!running) return;
        const left = window.RestTimer.remaining(state, Date.now());
        if (left <= 0) {
            // Done: a short vibration and a line for the screen reader, once
            navigator.vibrate?.(200);
            bar.timerText.textContent = 'Descanso terminado';
            bar.announce.textContent = 'Descanso terminado';
            timerShown = { sessionId: workout.id, state: window.RestTimer.skip() };
            writeTimer(workout.id, timerShown.state);
            bar.pause.textContent = 'Pausa';
            bar.timer.hidden = true;
            return;
        }
        placeTimer(bar);
        bar.timerText.textContent = `Descanso ${mmss(left)}`;
        bar.pause.textContent = state.pausedRemaining !== null ? 'Seguir' : 'Pausa';
    }

    // The timer's buttons: pause or resume, +30 s, skip
    function timerButtons(bar, workout) {
        const change = (fn) => {
            const current = timerShown?.sessionId === workout.id ? timerShown.state : readTimer(workout.id);
            timerShown = { sessionId: workout.id, state: fn(current) };
            writeTimer(workout.id, timerShown.state);
            paintBar(bar, workout);
        };
        bar.pause.onclick = () => change(s => (s.pausedRemaining !== null
            ? window.RestTimer.resume(s, Date.now()) : window.RestTimer.pause(s, Date.now())));
        bar.extra.onclick = () => change(s => window.RestTimer.extend(s, Date.now(), EXTRA_REST_SEC));
        bar.skip.onclick = () => change(() => window.RestTimer.skip());
    }

    function summaryLine(s) {
        const minutes = Math.round(s.durationSec / 60);
        // "0 de 1 ejercicios" counts only the exercises with all their series done; the series line says how many were done
        return `Entrenamiento terminado: ${minutes} min · ${s.exercisesTicked.length} de ${s.exercisesTotal} ejercicios completos · ${s.sets.done} de ${s.seriesPlanned} series hechas · ${number(Math.round(s.volumeKg))} kg de volumen`;
    }

    // The session on screen: the cards, then the bar at the bottom (progress, timer, Terminar)
    function sessionView(day, workout) {
        const bar = {
            counter: el('p', { class: 'workout-progress', 'aria-live': 'polite' }),
            time: el('span', { class: 'muted small' }),
            waiting: el('p', { class: 'tag-pending', text: '' }),
            timer: el('div', { class: 'rest-timer', hidden: true }),
            timerText: el('span', { class: 'rest-text' }),
            announce: el('span', { class: 'sr-only', 'aria-live': 'polite' }),
            pause: el('button', { type: 'button', class: 'btn', text: 'Pausa' }),
            extra: el('button', { type: 'button', class: 'btn', text: `+${EXTRA_REST_SEC} s` }),
            skip: el('button', { type: 'button', class: 'btn', text: 'Saltar' }),
            finish: el('button', { type: 'button', class: 'btn btn-primary', text: 'Terminar' }),
            auto: el('input', { type: 'checkbox', checked: restAuto() })
        };
        const handlers = {
            save: (exercise, set) => saveSet(workout, exercise, set).then((result) => { paintBar(bar, workout); return result; }),
            finished: (exercise, card, set) => {
                card.after(window.PortalWorkoutSets.effortRow(exercise, set, handlers));
                openNext(cards, exercise);
            }
        };
        const cards = workout.exercises.map(exercise => renderCard(exercise, handlers));
        bar.cards = cards;
        // The first card with series pending opens: the session resumes where it was
        cards.find(c => c.hasPending())?.setAttribute('open', '');
        const summary = el('div', { class: 'workout-summary', hidden: true });
        const box = el('section', { class: 'workout' },
            el('div', { class: 'workout-cards' }, ...cards),
            el('div', { class: 'workout-bar' },
                el('div', { class: 'workout-bar-top' }, bar.counter, bar.time),
                bar.waiting,
                bar.announce,
                el('label', { class: 'small switch' }, bar.auto, el('span', { text: ' Descanso automático' })),
                el('div', { class: 'workout-bar-actions' }, bar.finish)
            ),
            summary
        );
        bar.auto.addEventListener('change', () => saveRestAuto(bar.auto.checked));
        bar.timer.append(bar.timerText, bar.pause, bar.extra, bar.skip);   // not in the bar: placeTimer puts it on the exercise
        bar.finish.onclick = () => finish(day, workout, box, summary, bar.finish);
        timerButtons(bar, workout);
        paintBar(bar, workout);
        stopLoop();
        loop = setInterval(() => paintBar(bar, workout), 1000);
        return box;
    }

    // The card that was finished closes; the next one opens and gets the focus: the one that carries the timer (same rule)
    function openNext(cards, exercise) {
        const id = window.RestTimer.ownerOf(cards.map(c => ({ id: c.dataset.item, pending: c.hasPending() })), exercise.id);
        const next = cards.find(c => c.dataset.item === id);
        if (!next || next.dataset.item === exercise.id) return;
        next.open = true;
        next.querySelector('summary')?.focus({ preventScroll: false });
    }

    // Ends the session: first what waits goes out (a series with no signal must not be lost); then the summary, inline
    // A second tap while it is being finished does nothing; a session that already ended says so and shows the day
    async function finish(day, workout, box, summary, button) {
        button.disabled = true;
        try {
            await window.PortalWorkoutSets.flushSaves();   // the series waiting for the grouped save go now
            await syncNow();
            if (pendingCount() > 0) {
                toast('Esperá la señal: quedan series sin enviar');
                return;
            }
            let result;
            try {
                result = await api('/portal-api/workout/finish', { method: 'POST' });
            } catch (err) {
                if (err.status === 401) return reportError(err);
                if (err.status === 409) {
                    toast('Ese entrenamiento ya terminó');
                    return window.PortalDay.show(day.date);
                }
                toast(err.status === 0 ? 'Sin conexión: terminá cuando vuelva la señal' : err.message);
                return;
            }
            showSummary(day, result, box, summary);
        } finally {
            button.disabled = false;
        }
    }

    // A record of today, in words: "🏅 Sentadilla: 25 kg (antes 20 kg)"
    function recordLine(r) {
        const kg = v => `${number(v)} kg`;
        const text = r.kind === 'heaviest' ? `${kg(r.value)} (antes ${kg(r.previous)})`
            : r.kind === 'mostRepsAtWeight' ? `${number(r.value)} reps con ${kg(r.weightKg)} (antes ${number(r.previous)})`
                : `${kg(Math.round(r.value))} de 1RM estimado (antes ${kg(Math.round(r.previous))})`;
        return `🏅 ${r.name}: ${text}`;
    }

    function showSummary(day, result, box, summary) {
        stopLoop();
        window.PortalDay.markDone(day.date, result.exercisesTicked || []);
        box.querySelector('.workout-cards').hidden = true;
        box.querySelector('.workout-bar').hidden = true;
        const done = el('button', { type: 'button', class: 'btn btn-primary', text: 'Listo', onClick: () => window.PortalDay.show(day.date) });
        const records = (result.records || []).map(r => el('li', { text: recordLine(r) }));
        summary.replaceChildren(
            el('p', { class: 'workout-done', role: 'status', text: summaryLine(result) }),
            ...(records.length ? [el('h3', { text: 'Récords nuevos' }), el('ul', { class: 'workout-records' }, ...records)] : []),
            done);
        summary.hidden = false;
        done.focus();
    }

    function stopLoop() {
        if (loop) clearInterval(loop);
        loop = null;
    }

    // Shows the entry for today on Ejercicios, or the session in progress (its list hidden). Failures leave the list as is.
    async function attach({ day, slot, list }) {
        stopLoop();
        slot.replaceChildren();
        let workout;
        try {
            workout = await api('/portal-api/workout/current');
        } catch {
            return;
        }
        if (workout && workout.date === day.date) {
            list.hidden = true;
            slot.replaceChildren(sessionView(day, workout));
            return;
        }
        list.hidden = false;
        if (day.date !== day.today) return;
        slot.replaceChildren(el('button', {
            type: 'button', class: 'btn btn-primary workout-start', text: 'Empezar entrenamiento',
            onClick: () => start(day, slot, list)
        }));
    }

    async function start(day, slot, list) {
        await syncNow();   // the series still waiting go to the session they belong to, before a new one starts
        try {
            await api('/portal-api/workout/start', { method: 'POST', body: JSON.stringify({ date: day.today }) });
        } catch (err) {
            if (err.status === 401) return reportError(err);
            return toast(err.status === 0 ? 'Sin conexión: empezá cuando vuelva la señal' : err.message);
        }
        await attach({ day, slot, list });
    }

    window.PortalWorkout = { attach };
})();
