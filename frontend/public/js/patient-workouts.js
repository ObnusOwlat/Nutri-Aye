/**
 * patient-workouts.js - "Entrenamientos" in the patient's Seguimiento tab: the sessions of the last 30 days, and the
 * series the patient really did next to the plan's target. Read only: the plan is changed from the progression block.
 * Recepción gets 403 and sees no block.
 */

const PatientWorkouts = (function() {
    const api = (method, path) => State._api(method, path);
    const DAYS = 30;
    const STATUS = { active: 'en curso', finished: 'terminado', abandoned: 'abandonado' };

    // Adds the block to the Seguimiento tab and loads it
    function mount(container, patientId) {
        const box = document.createElement('div');
        box.className = 'patient-overview__section patient-workouts';
        box.dataset.patientId = patientId;
        container.append(box);
        load(box, patientId);
    }

    async function load(box, patientId) {
        const to = new Date();
        const from = new Date(to.getTime() - DAYS * 24 * 60 * 60 * 1000);
        const query = `?from=${CivilDate.today(from)}&to=${CivilDate.today(to)}`;
        try {
            const sessions = await api('GET', `/api/patients/${encodeURIComponent(patientId)}/workouts${query}`);
            box.innerHTML = html(sessions);
        } catch (err) {
            if (/no permite|403/i.test(err.message)) box.remove();
            else box.innerHTML = '<h4>Entrenamientos</h4><p class="text-muted">No se pudieron cargar los entrenamientos.</p>';
        }
    }

    const minutesOf = (session) => session.finishedAt
        ? Math.round((Date.parse(session.finishedAt) - Date.parse(session.startedAt)) / 60000) : null;

    // The series of one exercise, in order: what she did, and the plan's target for it
    function exerciseHtml(sets) {
        const first = sets[0];
        const target = DoseFormat.formatDose({ reps: first.target.reps, weightKg: first.target.kg, minutes: first.target.minutes }) || '—';
        const done = sets.map(s => s.done
            ? UI.escapeHtml(DoseFormat.formatDose({ reps: s.reps, weightKg: s.weightKg, minutes: s.minutes }) || 'hecha')
            : '<span class="text-muted">sin hacer</span>');
        return `<li><strong>${UI.escapeHtml(first.name)}</strong> · plan: ${UI.escapeHtml(target)}<br>
            ${done.map((d, i) => `${i + 1}: ${d}`).join(' · ')}</li>`;
    }

    function sessionHtml(session) {
        const byItem = new Map();
        for (const set of session.sets) {
            if (!byItem.has(set.itemId)) byItem.set(set.itemId, []);
            byItem.get(set.itemId).push(set);
        }
        const minutes = minutesOf(session);
        const meta = [STATUS[session.status] ?? session.status, minutes !== null ? `${minutes} min` : null].filter(Boolean).join(' · ');
        const exercises = [...byItem.values()].map(exerciseHtml).join('');
        return `<article class="workout-session" data-session="${UI.escapeHtml(session.id)}">
            <h5>${UI.formatDate(session.date)} <span class="text-muted">${UI.escapeHtml(meta)}</span></h5>
            <ul>${exercises || '<li class="text-muted">Sin series anotadas</li>'}</ul>
        </article>`;
    }

    function html(sessions) {
        const body = sessions.length
            ? [...sessions].reverse().map(sessionHtml).join('')
            : `<p class="text-muted">Sin entrenamientos en los últimos ${DAYS} días.</p>`;
        return `<h4>Entrenamientos</h4>${body}`;
    }

    return { mount };
})();
