// Patient portal, training: one exercise as a card with its series (kg, reps, ✓) and the quick adjust.
// The series starts with what she did last time (or the plan). A tap on ✓ saves what is typed; a change on a series
// already done saves too (grouped for a moment, so a run of +/− is one write). Nothing here talks to the server
// by itself: the caller saves (portal-workout.js).
(function () {
    'use strict';

    const { el, toast } = window.PortalApi;

    const STEP = { weightKg: 2.5, reps: 1, minutes: 5 };
    const NAME = { weightKg: 'Kilos', reps: 'Repeticiones', minutes: 'Minutos' };
    const UNIT = { weightKg: ' kg', reps: ' rep', minutes: ' min' };
    const EFFORTS = [['easy', 'Fácil'], ['ok', 'Justo'], ['hard', 'Me costó']];
    const GROUP_MS = 800;

    // An exercise by reps and kg; an activity by minutes (a walk has no reps)
    const fieldsOf = (exercise) => (exercise.reps == null && exercise.weightKg == null && exercise.minutes != null
        ? ['minutes'] : ['weightKg', 'reps']);

    // 42.5 is written 42,5 (the patient's language)
    const number = (value) => (value == null ? '—' : String(value).replace('.', ','));

    // Reads what the patient typed: "42,5" or "42.5". null when it is not a number.
    function parse(text) {
        const clean = String(text).trim().replace(',', '.');
        const value = Number(clean);
        return clean === '' || !Number.isFinite(value) ? null : value;
    }

    // "La vez anterior: 20 kg × 12 · 12 · 11" (null when no earlier session had this exercise)
    function previousLine(previous) {
        if (!previous || !previous.sets.length) return null;
        if (previous.sets[0].minutes != null) return `La vez anterior: ${previous.sets.map(s => number(s.minutes)).join(' · ')} min`;
        const kg = previous.sets[0].weightKg;
        const reps = previous.sets.map(s => number(s.reps)).join(' · ');
        return `La vez anterior: ${kg != null ? `${number(kg)} kg × ` : ''}${reps}`;
    }

    // Saves of a series that waits for the patient to stop tapping: set -> { timer, run }
    const grouped = new Map();

    function saveGrouped(set, run) {
        clearTimeout(grouped.get(set)?.timer);
        const timer = setTimeout(() => { grouped.delete(set); run(); }, GROUP_MS);
        grouped.set(set, { timer, run });
    }

    function dropGrouped(set) {
        clearTimeout(grouped.get(set)?.timer);
        grouped.delete(set);
    }

    // Runs the saves that wait now (before the session ends, so no series is left behind)
    function flushSaves() {
        const jobs = [...grouped.values()];
        grouped.clear();
        jobs.forEach(job => clearTimeout(job.timer));
        return Promise.all(jobs.map(job => job.run()));
    }

    // The effort of the exercise, once its last series is done: three small choices, optional
    function effortRow(exercise, set, handlers) {
        const chips = EFFORTS.map(([value, label]) => el('button', {
            type: 'button', class: 'effort-chip', text: label, 'aria-pressed': String(set.effort === value),
            onClick: async () => {
                set.effort = value;
                chips.forEach((chip, i) => chip.setAttribute('aria-pressed', String(EFFORTS[i][0] === value)));
                try {
                    await handlers.save(exercise, set);
                } catch (err) {
                    toast(err.message);
                }
            }
        }));
        return el('div', { class: 'effort-prompt', role: 'group', 'aria-label': `¿Cómo te fue con ${exercise.name}?` },
            el('p', { class: 'small', text: `¿Cómo te fue con ${exercise.name}? (opcional)` }),
            ...chips
        );
    }

    // handlers.save(exercise, set) → Promise: saves the series as it is now. Throws when it does not reach the server.
    // handlers.finished(exercise, card, set) runs when the last series of the card is done (the effort, the next card).
    function renderCard(exercise, handlers) {
        const rows = new Map(); // set -> { row, values: { field -> button }, check }
        const fields = fieldsOf(exercise);
        const count = el('span', { class: 'workout-count', text: '' });
        const adjust = el('div', { class: 'set-adjust', hidden: true });
        const previous = previousLine(exercise.previous);
        const card = el('details', { class: 'workout-card', 'data-item': exercise.id },
            el('summary', { class: 'workout-head' },
                el('span', { class: 'workout-name', text: exercise.name }),
                count
            ),
            el('div', { class: 'workout-body' },
                exercise.muscles?.length ? el('p', { class: 'muted small', text: exercise.muscles.join(' · ') }) : null,
                previous ? el('p', { class: 'small previous', text: previous }) : null,
                exercise.restSec ? el('p', { class: 'muted small', text: `Descanso: ${exercise.restSec} s` }) : null,
                exercise.description ? el('details', { class: 'exercise-how' },
                    el('summary', { text: 'Cómo se hace' }),
                    el('p', { class: 'pre-line', text: exercise.description })) : null,
                el('div', { class: 'set-list' }, ...exercise.sets.map(set => setRow(set))),
                adjust
            )
        );

        const allDone = () => [...rows.keys()].every(s => s.done);

        function paintCount() {
            const done = [...rows.keys()].filter(s => s.done).length;
            count.textContent = `${done} de ${rows.size} series`;
        }

        function paintRow(set) {
            const r = rows.get(set);
            for (const field of fields) {
                const button = r.values[field];
                button.textContent = `${number(set[field])}${UNIT[field]}`;
                button.setAttribute('aria-label', `Serie ${set.setIndex}, ${NAME[field].toLowerCase()}: ${number(set[field])}. Tocá para cambiar`);
            }
            r.check.setAttribute('aria-pressed', String(!!set.done));
            r.check.setAttribute('aria-label', `Serie ${set.setIndex} ${set.done ? 'hecha' : 'sin hacer'}`);
            r.row.classList.toggle('is-done', !!set.done);
        }

        // Opens the quick adjust for one value of one series: −, +, or typed (decimal keyboard).
        // The typed field follows the − and + (it shows the same value as the row).
        function openAdjust(set, field) {
            const input = el('input', {
                type: 'text', inputmode: 'decimal', class: 'adjust-input', 'aria-label': `${NAME[field]}, serie ${set.setIndex}`,
                value: number(set[field]) === '—' ? '' : number(set[field])
            });
            const change = (value) => {
                set[field] = value;
                input.value = number(value) === '—' ? '' : number(value);
                paintRow(set);
                // A series already done is saved again, grouped: a run of taps is one write
                if (set.done) saveGrouped(set, () => save(set));
            };
            input.addEventListener('change', () => change(parse(input.value)));
            adjust.replaceChildren(
                el('p', { class: 'small', text: `Serie ${set.setIndex}: ${NAME[field].toLowerCase()}` }),
                el('div', { class: 'adjust-row' },
                    el('button', { type: 'button', class: 'btn adjust-btn', 'aria-label': 'Quitar', text: '−',
                        onClick: () => change(Math.max(0, +((set[field] ?? 0) - STEP[field]).toFixed(1))) }),
                    input,
                    el('button', { type: 'button', class: 'btn adjust-btn', 'aria-label': 'Sumar', text: '+',
                        onClick: () => change(+((set[field] ?? 0) + STEP[field]).toFixed(1)) })
                ),
                el('button', { type: 'button', class: 'btn', text: 'Listo', onClick: () => { adjust.hidden = true; } })
            );
            adjust.hidden = false;
            input.focus();
        }

        async function save(set) {
            try {
                await handlers.save(exercise, set);
            } catch (err) {
                toast(err.message);
            }
        }

        async function toggle(set) {
            const row = rows.get(set);
            const nextDone = !set.done;
            dropGrouped(set);   // the ✓ saves the whole series now: a grouped save of it is not needed
            set.done = nextDone;
            row.check.disabled = true;
            paintRow(set);
            paintCount();
            try {
                await handlers.save(exercise, set);
                if (nextDone && allDone()) {
                    card.open = false;
                    handlers.finished(exercise, card, set);
                }
            } catch (err) {
                set.done = !nextDone;
                paintRow(set);
                paintCount();
                toast(err.message);
            } finally {
                row.check.disabled = false;
            }
        }

        function setRow(set) {
            const values = {};
            for (const field of fields) {
                values[field] = el('button', { type: 'button', class: 'set-value', 'data-field': field, onClick: () => openAdjust(set, field) });
            }
            const check = el('button', { type: 'button', class: 'set-check', text: '✓', onClick: () => toggle(set) });
            const row = el('div', { class: 'set-row' }, el('span', { class: 'set-no', text: `Serie ${set.setIndex}` }), ...Object.values(values), check);
            rows.set(set, { row, values, check });
            paintRow(set);
            return row;
        }

        paintCount();
        card.hasPending = () => !allDone();
        return card;
    }

    window.PortalWorkoutSets = { renderCard, effortRow, flushSaves, number, parse, previousLine };
})();
