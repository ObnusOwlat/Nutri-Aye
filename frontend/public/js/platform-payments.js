/**
 * platform-payments.js - Part of the consultorio ficha: register a payment with
 * "pagado hasta" (invoice number optional) and void one. Payments are never
 * edited or deleted: a wrong one is voided with a reason and stays on record.
 */

const PlatformPayments = (function() {
    const { esc, pick, money, day, api } = Platform;
    const DEFAULT_METHODS = ['transferencia', 'efectivo'];

    function methods(settings) {
        const raw = settings.payment_methods;
        try {
            const list = typeof raw === 'string' ? JSON.parse(raw) : raw;
            return Array.isArray(list) && list.length ? list : DEFAULT_METHODS;
        } catch { return DEFAULT_METHODS; }
    }

    function form({ data, settings }) {
        const sub = data.subscription || {};
        return `
            <form class="form-row" data-form="payment">
                <div class="form-group"><label class="form-label">Monto</label><input class="form-input" name="amount" type="number" min="1" required value="${esc(pick(sub, 'price') ?? '')}"></div>
                <div class="form-group"><label class="form-label">Moneda</label><input class="form-input" name="currency" maxlength="3" value="${esc(pick(sub, 'currency') || 'PYG')}"></div>
                <div class="form-group"><label class="form-label">Método</label>
                    <select class="form-select" name="method">${methods(settings).map((m) => `<option>${esc(m)}</option>`).join('')}</select></div>
                <div class="form-group"><label class="form-label">Referencia</label><input class="form-input" name="reference" placeholder="Nº de transferencia"></div>
                <div class="form-group"><label class="form-label">N.º de factura (opcional)</label><input class="form-input" name="invoiceNumber"></div>
                <div class="form-group"><label class="form-label" for="${DateField.textId('platform-paid-through')}">Pagado hasta</label>${DateField.html({ id: 'platform-paid-through', name: 'paidThrough', required: true, label: 'La fecha de pago', ariaLabel: 'Pagado hasta' })}</div>
                <button class="btn btn--primary" type="submit">Registrar pago</button>
            </form>`;
    }

    function row(p) {
        const voided = pick(p, 'voidedAt');
        return `
            <tr class="${voided ? 'inactive' : ''}" data-id="${esc(p.id)}">
                <td>${esc(day(pick(p, 'paidAt')))}</td>
                <td>${money(p.amount, p.currency)}</td>
                <td>${esc(p.method)}${p.reference ? ` · ${esc(p.reference)}` : ''}</td>
                <td>${esc(pick(p, 'invoiceNumber') || '—')}</td>
                <td>${esc(day(pick(p, 'periodTo')))}</td>
                <td class="actions">${voided ? `Anulado el ${esc(day(voided))}` : '<button class="btn btn--quiet-danger btn--sm" type="button" data-action="void">Anular</button>'}</td>
            </tr>`;
    }

    function html(ctx) {
        const payments = ctx.data.payments || [];
        return `
            <section>
                <h5>Registrar pago</h5>
                ${form(ctx)}
                <h5>Pagos</h5>
                ${payments.length ? `
                <table class="users-table platform-table">
                    <thead><tr><th>Fecha</th><th>Monto</th><th>Método</th><th>Factura</th><th>Pagado hasta</th><th></th></tr></thead>
                    <tbody>${payments.map(row).join('')}</tbody>
                </table>` : '<p class="text-muted">Todavía no hay pagos.</p>'}
            </section>`;
    }

    // The reason is typed in the same row, so nothing opens on top of the ficha
    function askReason(cell) {
        cell.innerHTML = `
            <form class="platform-void" data-form="void">
                <input class="form-input" name="reason" placeholder="Motivo" required>
                <button class="btn btn--quiet-danger btn--sm" type="submit">Anular</button>
            </form>`;
        cell.querySelector('input').focus();
    }

    async function click(action, el) {
        if (action !== 'void') return false;
        askReason(el.closest('td'));
        return true;
    }

    async function submit(name, form, { orgId }) {
        if (name === 'void') {
            const id = form.closest('tr').dataset.id;
            await api('POST', `/payments/${encodeURIComponent(id)}/void`, { reason: form.elements.reason.value.trim() });
            UI.toastSuccess('Pago anulado');
            Platform.reload();
            return true;
        }
        if (name !== 'payment') return false;
        if (!DateField.validate(form)) return false;
        const v = Object.fromEntries(new FormData(form));
        await api('POST', `/orgs/${encodeURIComponent(orgId)}/payments`, {
            amount: Number(v.amount),
            currency: (v.currency || 'PYG').trim().toUpperCase(),
            method: v.method,
            reference: v.reference.trim() || null,
            invoiceNumber: v.invoiceNumber.trim() || null,
            paidThrough: v.paidThrough
        });
        UI.toastSuccess(`Pago registrado. Al día hasta el ${day(v.paidThrough)}`);
        Platform.reload();
        return true;
    }

    return { html, click, submit };
})();
