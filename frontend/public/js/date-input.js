/**
 * date-input.js - Fechas en formato dd/mm/aaaa (texto con máscara).
 * El formulario la muestra y la lee así; la base sigue guardando aaaa-mm-dd (ISO).
 * Funciones puras: el test del backend también las usa (backend/test/date-input.test.js).
 */
(function (root) {
    const DMY = /^(\d{2})\/(\d{2})\/(\d{4})$/;
    const MIN_YEAR = 1900;

    const civil = typeof module !== 'undefined' && module.exports ? require('./civil-date') : root.CivilDate;

    // "dd/mm/aaaa" -> { iso: "aaaa-mm-dd" | null, error: string | null }
    // Vacío es válido (sin fecha). today se inyecta para poder probar.
    // opts.label: nombre del campo para los mensajes; opts.allowFuture: acepta fechas futuras
    // (por defecto no, pensado para la fecha de nacimiento).
    function isoFromDisplay(text, today = civil.today(), opts = {}) {
        const label = opts.label || 'La fecha de nacimiento';
        const value = String(text ?? '').trim();
        if (!value) return { iso: null, error: null };
        const m = DMY.exec(value);
        if (!m) return { iso: null, error: `${label} debe tener el formato dd/mm/aaaa` };
        const day = Number(m[1]);
        const month = Number(m[2]);
        const year = Number(m[3]);
        const probe = new Date(Date.UTC(year, month - 1, day));
        const realDate = probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
        if (!realDate) return { iso: null, error: `${label} no existe` };
        if (year < MIN_YEAR) return { iso: null, error: 'Revisá el año' };
        const iso = `${m[3]}-${m[2]}-${m[1]}`;
        if (!opts.allowFuture && iso > today) return { iso: null, error: `${label} no puede ser futura` };
        return { iso, error: null };
    }

    // "aaaa-mm-dd" (o ISO con hora) -> "dd/mm/aaaa"; vacío si no hay fecha
    function displayFromIso(iso) {
        const datePart = String(iso ?? '').slice(0, 10);
        const [y, m, d] = datePart.split('-');
        return d ? `${d}/${m}/${y}` : '';
    }

    // Máscara dd/mm/aaaa por campos fijos (día 2, mes 2, año 4). Las cifras que sobran
    // de un campo pasan al siguiente, así el año nunca se corre al borrar o corregir.
    const SEP = /[\/\-.]/;
    const CAPS = [2, 2, 4];

    // Texto -> campos. pad: un día o mes de un solo dígito seguido de separador se
    // completa con cero ("1/3/1990" -> "01/03/1990"). Solo se usa al pegar o al tipear
    // un separador, nunca al borrar ni al tipear dígitos sueltos.
    function parseFields(raw, pad) {
        const groups = String(raw).split(SEP);
        const fields = [];
        let carry = '';
        for (let i = 0; i < groups.length && fields.length < 3; i++) {
            const cur = carry + groups[i].replace(/\D/g, '');
            const cap = CAPS[fields.length];
            let val = cur.slice(0, cap);
            carry = cur.slice(cap);
            if (pad && i < groups.length - 1 && fields.length < 2 && val.length === 1) val = `0${val}`;
            fields.push(val);
        }
        while (carry && fields.length < 3) {
            const cap = CAPS[fields.length];
            fields.push(carry.slice(0, cap));
            carry = carry.slice(cap);
        }
        return fields;
    }

    // Campos -> texto. keep: mantiene las barras que el usuario dejó (al borrar), aunque
    // el campo siguiente esté vacío. Sin keep, una barra sin nada detrás no se muestra.
    function render(fields, sepCount, keep) {
        let out = fields[0] || '';
        for (let k = 1; k < 3; k++) {
            const hasSep = keep && sepCount >= k;
            const hasNext = fields.slice(k).some(Boolean);
            if (hasSep || hasNext) out += `/${fields[k] || ''}`;
        }
        return out;
    }

    function maskDisplay(text, { pad = true } = {}) {
        const raw = String(text ?? '');
        const sepCount = (raw.match(/[\/\-.]/g) || []).length;
        return render(parseFields(raw, pad), sepCount, !pad);
    }

    // Una edición del navegador (raw = valor ya cambiado, caret = cursor después del cambio)
    // -> valor enmascarado y cursor. Borrar y tipear dígitos no rellenan; pegar y tipear
    // un separador sí. El cursor se calcula con el texto enmascarado del prefijo.
    function editAt(raw, caret, { inputType = '', data = '' } = {}) {
        const text = String(raw ?? '');
        const deleting = String(inputType).startsWith('delete');
        const plain = (inputType === 'insertText' || inputType === 'insertCompositionText') && !SEP.test(data || '');
        const pad = !deleting && !plain;
        const value = maskDisplay(text, { pad });
        const before = text.slice(0, caret ?? text.length);
        const pos = maskDisplay(before, { pad }).length;
        return { value, caret: Math.min(pos, value.length) };
    }

    const api = { isoFromDisplay, displayFromIso, maskDisplay, editAt };
    root.DateInput = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
