/**
 * date-field.js - Campo de fecha único para toda la app.
 * Texto dd/mm/aaaa con máscara (DateInput.editAt) y, salvo kind 'birth', un botón de calendario.
 * El id y el name van en un input oculto con el valor ISO aaaa-mm-dd, así .value y FormData
 * de los consumidores siguen igual. Los eventos input/change del oculto se disparan cuando cambia.
 * Listeners delegados en document (sin handlers en línea: CSP).
 *   DateField.html({ id, name, value, required, label, kind, ariaLabel })
 *   DateField.textId(id)            -> id del texto visible (para <label for>)
 *   DateField.validate(root)        -> true si todas las fechas de root están bien; si no, muestra el error
 *   DateField.set(idOrEl, iso)      -> cambia la fecha desde código (actualiza texto y calendario)
 *   DateField.syncAll(root)         -> vuelve a poner el texto según el ISO (después de form.reset())
 */
const DateField = (function () {
    const ICON = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';

    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const isoOf = (value) => { const s = String(value ?? '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; };
    const textId = (id) => `${id}-texto`;
    const fieldOf = (el) => el.closest('[data-date-field]');
    const parts = (field) => ({
        text: field.querySelector('.date-field__text'),
        iso: field.querySelector('[data-date-iso]'),
        native: field.querySelector('[data-date-native]'),
        err: field.querySelector('.date-field__error')
    });
    const optsOf = (field) => ({ label: field.dataset.label || 'La fecha', allowFuture: field.dataset.kind !== 'birth' });

    function html({ id, name = id, value = '', required = false, label = 'Fecha', kind = 'date', ariaLabel }) {
        const iso = isoOf(value);
        const calendar = kind !== 'birth';
        return `<span class="date-field" data-date-field data-kind="${esc(kind)}" data-label="${esc(label)}">
            <input type="text" id="${textId(id)}" class="form-input date-field__text" inputmode="numeric" maxlength="10" autocomplete="off"
                   placeholder="dd/mm/aaaa" value="${esc(DateInput.displayFromIso(iso))}" aria-label="${esc(ariaLabel || label)}"
                   aria-describedby="${esc(id)}-error"${required ? ' required' : ''}>
            ${calendar ? `<button type="button" class="btn btn--secondary btn--sm date-field__btn" data-date-pick aria-label="Abrir calendario">${ICON}</button>
            <input type="date" class="date-field__native" tabindex="-1" aria-hidden="true" value="${iso}" data-date-native>` : ''}
            <input type="hidden" id="${esc(id)}" name="${esc(name)}" value="${iso}" data-date-iso>
            <small class="date-field__error" id="${esc(id)}-error" role="alert" hidden></small>
        </span>`;
    }

    function showError(field, message) {
        const p = parts(field);
        p.err.textContent = message || '';
        p.err.hidden = !message;
        p.text.setAttribute('aria-invalid', message ? 'true' : 'false');
    }

    function emit(hidden) {
        hidden.dispatchEvent(new Event('input', { bubbles: true }));
        hidden.dispatchEvent(new Event('change', { bubbles: true }));
    }

    // Mensaje de error del campo, o '' si está bien (vacío solo es válido si no es obligatorio)
    function errorOf(field) {
        const p = parts(field);
        const txt = p.text.value.trim();
        if (!txt) return p.text.required ? `${optsOf(field).label} es obligatoria` : '';
        const r = DateInput.isoFromDisplay(txt, undefined, optsOf(field));
        return r.error || '';
    }

    function validate(root) {
        let ok = true;
        let first = null;
        root.querySelectorAll('[data-date-field]').forEach((field) => {
            const message = errorOf(field);
            showError(field, message);
            if (message) { ok = false; first = first || field; }
            else {
                const p = parts(field);
                const iso = p.text.value.trim() ? DateInput.isoFromDisplay(p.text.value, undefined, optsOf(field)).iso || '' : '';
                p.iso.value = iso;
                if (p.native) p.native.value = iso;
            }
        });
        if (first) parts(first).text.focus();
        return ok;
    }

    function setIso(field, iso) {
        const p = parts(field);
        const changed = p.iso.value !== iso;
        p.iso.value = iso;
        if (p.native) p.native.value = iso;
        p.text.value = DateInput.displayFromIso(iso);
        showError(field, '');
        if (changed) emit(p.iso);
    }

    function set(target, iso) {
        const el = typeof target === 'string' ? document.getElementById(target) : target;
        const field = el && fieldOf(el);
        if (field) setIso(field, isoOf(iso));
    }

    function syncAll(root) {
        root.querySelectorAll('[data-date-field]').forEach((field) => {
            const p = parts(field);
            const iso = isoOf(p.iso.value);
            p.text.value = DateInput.displayFromIso(iso);
            if (p.native) p.native.value = iso;
            showError(field, '');
        });
    }

    // Texto escrito: máscara + ISO en el oculto (vacío mientras la fecha esté incompleta o sea inválida)
    document.addEventListener('input', (e) => {
        const t = e.target;
        if (!t.classList || !t.classList.contains('date-field__text')) return;
        const field = fieldOf(t);
        const res = DateInput.editAt(t.value, t.selectionStart, { inputType: e.inputType, data: e.data });
        if (res.value !== t.value) {
            t.value = res.value;
            t.setSelectionRange(res.caret, res.caret);
        }
        const r = DateInput.isoFromDisplay(res.value, undefined, optsOf(field));
        const iso = r.iso || '';
        const p = parts(field);
        showError(field, res.value.length === 10 ? (r.error || '') : '');
        if (p.iso.value !== iso) {
            p.iso.value = iso;
            if (p.native) p.native.value = iso;
            emit(p.iso);
        }
    });

    document.addEventListener('change', (e) => {
        const t = e.target;
        if (!t.classList) return;
        if (t.classList.contains('date-field__text')) {
            showError(fieldOf(t), errorOf(fieldOf(t)));
        } else if (t.hasAttribute && t.hasAttribute('data-date-native')) {
            setIso(fieldOf(t), isoOf(t.value));
        }
    });

    document.addEventListener('click', (e) => {
        const btn = e.target.closest && e.target.closest('[data-date-pick]');
        if (!btn) return;
        const native = parts(fieldOf(btn)).native;
        if (!native) return;
        try { native.showPicker(); } catch (_) { native.focus(); native.click(); }
    });

    document.addEventListener('reset', (e) => {
        setTimeout(() => syncAll(e.target), 0);
    });

    return { html, textId, validate, set, syncAll };
})();
