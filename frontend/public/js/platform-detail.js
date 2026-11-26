/**
 * platform-detail.js - Ficha de un consultorio. Composes the parts that own
 * their own forms (PlatformPlan, PlatformPayments) and shows who uses the seats.
 */

(function() {
    const { esc, pick, day, badge, quota, api } = Platform;
    const PARTS = () => [PlatformPlan, PlatformPayments, PlatformRecovery];
    let ctx = null;

    // The platform counts licencias; it does not see who the patients are
    function accesses(list) {
        if (!list.length) return '<p class="text-muted">Ningún paciente tiene el portal activo.</p>';
        const byQuota = list.filter((a) => pick(a, 'pausedReason') === 'quota').length;
        const manual = list.filter((a) => pick(a, 'pausedReason') === 'manual').length;
        return `<p>${list.length - byQuota - manual} en uso${byQuota ? `, ${byQuota} pausados por cupo` : ''}${manual ? `, ${manual} pausados por el consultorio` : ''}.</p>`;
    }

    function header(data) {
        const sub = data.subscription || {};
        const state = sub.state || sub.status || 'unlimited';
        const pending = pick(sub, 'pendingSeats') != null
            ? `<p class="platform-warning">Baja de cupo avisada: pasa a ${esc(pick(sub, 'pendingSeats'))} el ${esc(day(pick(sub, 'pendingFrom')))}.</p>` : '';
        return `
            <button class="btn btn--secondary btn--sm" type="button" data-go="orgs">← Consultorios</button>
            <h4 class="platform-title">${esc(data.org.name)} ${badge(state)}</h4>
            <p class="text-muted">${esc(pick(sub, 'contactEmail') || '')} ${esc(pick(sub, 'contactPhone') || '')}</p>
            <p>Cupo: ${quota(data.accessesUsed.filter((a) => !pick(a, 'pausedReason')).length, pick(sub, 'seats'))}
               · Pagado hasta: <strong>${esc(day(pick(sub, 'currentPeriodEnd')))}</strong>
               ${state === 'trial' && pick(sub, 'trialEndsAt') ? `· Prueba hasta: ${esc(day(pick(sub, 'trialEndsAt')))}` : ''}</p>
            ${pending}`;
    }

    async function render(box, orgId) {
        const [data, plans, settings] = await Promise.all([
            api('GET', `/orgs/${encodeURIComponent(orgId)}`),
            api('GET', '/plans'),
            api('GET', '/settings')
        ]);
        ctx = { orgId, data, plans: plans.plans || plans, settings: settings.settings || {} };
        box.innerHTML = `
            <div class="platform-detail">
                ${header(data)}
                ${PARTS().map((p) => p.html(ctx)).join('')}
                <section><h5>Accesos al portal</h5>${accesses(data.accessesUsed)}</section>
            </div>`;
    }

    async function click(action, el) {
        for (const part of PARTS()) if (await part.click?.(action, el, ctx)) return;
    }

    async function submit(name, form) {
        for (const part of PARTS()) if (await part.submit?.(name, form, ctx)) return;
    }

    Platform.register('detail', { render, click, submit });
})();
