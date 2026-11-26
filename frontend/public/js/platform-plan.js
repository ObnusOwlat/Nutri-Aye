/**
 * platform-plan.js - Part of the consultorio ficha: assign plan, seats and
 * price, and suspend or reactivate. Lowering the seats does not pause anyone
 * right away: the server keeps a notice, and this says so.
 */

const PlatformPlan = (function() {
    const { esc, pick, day, api } = Platform;

    function html({ data, plans }) {
        const sub = data.subscription || {};
        const planId = pick(sub, 'planId');
        const suspended = sub.status === 'suspended';
        return `
            <section>
                <h5>Plan</h5>
                <form class="form-row" data-form="plan">
                    <div class="form-group"><label class="form-label">Plan</label>
                        <select class="form-select" name="planId" data-change="pick-plan">
                            <option value="">Sin plan (a medida)</option>
                            ${plans.filter((p) => p.active || p.id === planId).map((p) => `<option value="${esc(p.id)}" ${p.id === planId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
                        </select></div>
                    <div class="form-group"><label class="form-label">Pacientes con portal</label><input class="form-input" name="seats" type="number" min="0" required value="${esc(pick(sub, 'seats') ?? '')}"></div>
                    <div class="form-group"><label class="form-label">Precio</label><input class="form-input" name="price" type="number" min="0" required value="${esc(pick(sub, 'price') ?? '')}"></div>
                    <div class="form-group"><label class="form-label">Moneda</label><input class="form-input" name="currency" value="${esc(pick(sub, 'currency') || 'PYG')}" maxlength="3"></div>
                    <button class="btn btn--primary" type="submit">Guardar plan</button>
                </form>
                <button class="btn ${suspended ? 'btn--secondary' : 'btn--quiet-danger'} btn--sm" type="button" data-action="${suspended ? 'unsuspend' : 'suspend'}">
                    ${suspended ? 'Quitar suspensión' : 'Suspender consultorio'}</button>
                ${suspended ? '<p class="platform-note">Suspendido a mano: un pago no levanta la suspensión, solo este botón.</p>' : ''}
            </section>`;
    }

    function pickPlan(select, { plans }) {
        const plan = plans.find((p) => p.id === select.value);
        if (!plan) return;
        const form = select.form;
        form.elements.seats.value = plan.patientSeats;
        form.elements.price.value = plan.price;
        form.elements.currency.value = plan.currency;
    }

    async function setSuspended(suspended, { orgId }) {
        await api('PUT', `/orgs/${encodeURIComponent(orgId)}/suspension`, { suspended });
        UI.toastSuccess(suspended ? 'Consultorio suspendido' : 'Suspensión quitada');
        Platform.reload();
    }

    async function click(action, el, ctx) {
        if (action === 'pick-plan') { pickPlan(el, ctx); return true; }
        if (action === 'unsuspend') { await setSuspended(false, ctx); return true; }
        if (action === 'suspend') {
            // El consultorio y sus pacientes pierden el portal: se pregunta antes.
            UI.confirmDanger('¿Suspender este consultorio? Sus pacientes ven "Acceso pausado" hasta que lo reactives. El consultorio sigue entrando a su sistema.',
                () => setSuspended(true, ctx), 'Suspender');
            return true;
        }
        return false;
    }

    async function submit(name, form, { orgId }) {
        if (name !== 'plan') return false;
        const v = Object.fromEntries(new FormData(form));
        const result = await api('PUT', `/orgs/${encodeURIComponent(orgId)}/plan`, {
            planId: v.planId || null,
            seats: Number(v.seats),
            price: Number(v.price),
            currency: (v.currency || 'PYG').trim().toUpperCase()
        });
        if (result.pendingPause?.length) {
            UI.toastWarning(`El cupo baja: ${result.pendingPause.length} accesos se pausan el ${day(result.noticeFrom)}. Se le avisa al consultorio.`);
        } else if (result.pausedNow?.length) {
            UI.toastWarning(`Se pausaron ${result.pausedNow.length} accesos`);
        } else {
            UI.toastSuccess('Plan guardado');
        }
        Platform.reload();
        return true;
    }

    return { html, click, submit };
})();
