/**
 * my-plan.js - "Tu plan" window (admin and nutricionista, read only): plan,
 * "usaste X de Y", expiry, and a notice of seat reduction with who would be
 * paused. The patient never sees any of this: only the consultorio does.
 */

const MyPlan = (function() {
    const esc = (v) => UI.escapeHtml(v ?? '');
    const day = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
    const LABELS = { trial: 'Prueba gratis', active: 'Al día', grace: 'Vencido, en gracia', paused: 'Vencido', suspended: 'Suspendido' };

    async function load() {
        const res = await fetch('/api/subscription');
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || `Error ${res.status}`);
        return json.data ?? json;
    }

    function statement(s) {
        if (s.state === 'trial') return `Estás en la prueba gratis hasta el ${day(s.trialEndsAt)}.`;
        if (s.state === 'active') return `Tu plan está pagado hasta el ${day(s.currentPeriodEnd)}.`;
        if (s.state === 'grace') return `Tu plan venció el ${day(s.currentPeriodEnd)}. Tenés hasta el ${day(s.graceUntil)} para regularizarlo; después se pausa el acceso al portal de tus pacientes.`;
        if (s.state === 'paused') return 'Tu plan está vencido: el portal de tus pacientes está pausado. Tu sistema sigue funcionando con normalidad.';
        return 'Tu plan está suspendido: el portal de tus pacientes está pausado. Tu sistema sigue funcionando con normalidad.';
    }

    function pending(p) {
        if (!p) return '';
        const names = (p.wouldPause || []).map((w) => `<li>${esc(w.patientName)}</li>`).join('');
        return `
            <div class="platform-warning">
                <strong>El cupo baja a ${esc(p.seats)} el ${esc(day(p.from))}.</strong>
                ${names ? `<p>Se pausaría el acceso al portal de:</p><ul class="platform-list">${names}</ul>
                <p>Antes de esa fecha podés elegir vos a quiénes pausar o desactivar desde la ficha de cada paciente. Nada se borra: se reactivan al tener lugar.</p>`
                    : '<p>Con tus accesos actuales no se pausaría a nadie.</p>'}
            </div>`;
    }

    function render(s) {
        if (s.state === 'unlimited') return '<p>Tu consultorio no tiene límite de pacientes con acceso al portal.</p>';
        const full = s.seats != null && s.used >= s.seats;
        return `
            <div class="my-plan">
                <p><strong>${esc(s.planName || 'Plan a medida')}</strong>
                    <span class="platform-badge platform-badge--${esc(s.state)}">${esc(LABELS[s.state] || s.state)}</span></p>
                <p class="my-plan__usage${full ? ' platform-quota--full' : ''}">Usaste ${esc(s.used)} de ${esc(s.seats)} licencias</p>
                <p>${esc(statement(s))}</p>
                ${pending(s.pending)}
            </div>`;
    }

    async function open() {
        UI.openModal({ title: 'Tu plan', content: '<div id="my-plan"><p class="text-muted">Cargando...</p></div>', hideFooter: true });
        const box = document.getElementById('my-plan');
        try { box.innerHTML = render(await load()); } catch (error) { box.innerHTML = `<p class="text-muted">${esc(error.message)}</p>`; }
    }

    return { open };
})();
