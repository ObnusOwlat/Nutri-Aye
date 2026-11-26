/**
 * anamnesis-form.js - Draws the anamnesis form from AnamnesisSchema and reads it back.
 * Every input carries its path in data-k; data-store="patient" marks the patient's own
 * fields (physical activity), so one pass splits the answers into the two records.
 * Sí/No questions are dropdowns (S or N on the keyboard); choices are pills.
 * Each question is an .anam-q block (what the progress counts); data-when="<key>" hides a
 * follow-up until its parent question is answered "Sí". Hidden answers are kept, not erased.
 */
const AnamnesisForm = (function() {
    const esc = (v) => UI.escapeHtml(v ?? '');
    const LEVEL_EXTRA = { very_active: 'Muy intensa' };
    const YESNO = [['si', 'Sí'], ['no', 'No']];
    const idOf = (key) => `anam-${key.replace(/\./g, '-')}`;

    // Stored yes/no (true/false for the patient's record, 'si'/'no' in the form's answers)
    const yesNo = (v) => (v === true || v === 'si' ? 'si' : (v === false || v === 'no' ? 'no' : ''));
    const attrs = (field) => `data-k="${field.key}"${field.store ? ` data-store="${field.store}"` : ''}`;
    const whenAttr = (key, value) => (key ? ` data-when="${key}"${yesNo(value) === 'si' ? '' : ' hidden'}` : '');

    function textInput(field, value, placeholder = field.placeholder) {
        return `<input type="text" class="form-input" id="${idOf(field.key)}" ${attrs(field)} value="${esc(value)}"${placeholder ? ` placeholder="${esc(placeholder)}"` : ''}>`;
    }

    function numberInput(field, value) {
        return `<span class="anam-num">
            <input type="number" class="form-input" id="${idOf(field.key)}" ${attrs(field)} value="${esc(value)}" min="0"${field.max ? ` max="${field.max}"` : ''} step="${field.step || 1}" inputmode="decimal">
            ${field.unit ? `<span class="anam-unit">${esc(field.unit)}</span>` : ''}</span>`;
    }

    // Date in the app's own dd/mm/aaaa field; its hidden ISO input gets the data-k in bind()
    function dateInput(field, value) {
        return `<span data-date-k="${field.key}">${DateField.html({ id: idOf(field.key), value: value || '', label: field.label, ariaLabel: field.label })}</span>`;
    }

    // Sí/No as a dropdown: with the keyboard, S or N chooses and Tab goes on to the next question
    function yesNoSelect(field, value, bool) {
        const v = yesNo(value);
        return `<select class="form-input anam-yn" id="${idOf(field.key)}" ${attrs(field)} data-yn${bool ? ' data-kind="bool"' : ''} aria-label="${esc(field.label || '')}">
            <option value=""${v ? '' : ' selected'}>—</option>${YESNO.map(([k, l]) => `<option value="${k}"${v === k ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
    }

    // Pills for the options of a choice. Clicking the chosen one again clears it (see bind)
    function radios(field, value, options) {
        return `<div class="anam-radios" role="radiogroup" aria-label="${esc(field.label || '')}">${options.map(([v, l]) => `
            <label><input type="radio" name="r-${field.key}" value="${esc(v)}" ${attrs(field)}${value === v ? ' checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;
    }

    function choice(field, value) {
        const items = field.items.map(i => [i.v, i.l]);
        if (value && !items.some(([v]) => v === value)) items.push([value, LEVEL_EXTRA[value] || value]);
        return radios(field, value, items);
    }

    function checks(field, chosen = {}) {
        return `<div class="anam-radios anam-radios--multi">${field.items.map(([k, l]) => `
            <label><input type="checkbox" data-k="${field.key}.${k}"${chosen?.[k] ? ' checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;
    }

    // One question: label + control, by type
    function fieldHtml(field, record) {
        const value = AnamnesisSchema.valueOf(field, record);
        const parent = field.when && AnamnesisSchema.FIELDS.find(f => f.key === field.when);
        const when = whenAttr(field.when, parent && AnamnesisSchema.valueOf(parent, record));
        const wrap = (control, mod = '') => `
            <div class="anam-field anam-q${field.wide ? ' anam-field--wide' : ''}${mod}"${when}>
                <label class="anam-field__label"${['text', 'number', 'area', 'yesno'].includes(field.type) ? ` for="${idOf(field.key)}"` : ''}>${esc(field.label)}</label>${control}
            </div>`;
        switch (field.type) {
            case 'text': return wrap(textInput(field, value));
            case 'number': return wrap(numberInput(field, value));
            case 'date': return wrap(dateInput(field, value));
            case 'area': return wrap(`<textarea class="form-input" rows="2" id="${idOf(field.key)}" data-k="${field.key}">${esc(value)}</textarea>`);
            case 'yesno': return wrap(yesNoSelect(field, value, field.store === 'patient'), ' anam-field--inline');
            case 'choice': return wrap(choice(field, value));
            case 'checks': return wrap(checks(field, value));
            case 'note': return `<p class="text-muted anam-note">${esc(field.text)}</p>`;
            case 'sub': return `<h5 class="anam-sub">${esc(field.text)}</h5>`;
            case 'family': return family(field, value);
            case 'substances': return substances(field, value);
            default: return '';
        }
    }

    // Antecedente familiar: Sí/No, and only if Sí the relative (for "Otras", also the disease)
    function family(field, value) {
        const v = value || {};
        const presence = `${field.key}.presencia`;
        return `
            <div class="anam-line anam-q">
                <span class="anam-line__name">${esc(field.label)}</span>
                ${yesNoSelect({ key: presence, label: field.label }, v.presencia)}
                <span class="anam-line__more"${whenAttr(presence, v.presencia)}>
                    ${field.specify ? textInput({ key: `${field.key}.especificar` }, v.especificar, '¿Cuál?') : ''}
                    ${textInput({ key: `${field.key}.parentesco` }, v.parentesco, 'Parentesco')}
                </span>
            </div>`;
    }

    // Sustancia: Sí/No, and only if Sí its type, frequency and amount
    function substances(field, value) {
        const all = value || {};
        return `<div class="anam-lines anam-field--wide">${field.items.map(([k, label]) => {
            const s = all[k] || {};
            const base = `${field.key}.${k}`;
            return `
                <div class="anam-line anam-q">
                    <span class="anam-line__name">${esc(label)}</span>
                    ${yesNoSelect({ key: `${base}.presencia`, label }, s.presencia)}
                    <span class="anam-line__more"${whenAttr(`${base}.presencia`, s.presencia)}>
                        ${textInput({ key: `${base}.tipo` }, s.tipo, 'Tipo')}
                        ${textInput({ key: `${base}.frecuencia` }, s.frecuencia, 'Frecuencia')}
                        ${textInput({ key: `${base}.cantidad` }, s.cantidad, 'Cantidad')}
                    </span>
                </div>`;
        }).join('')}</div>`;
    }

    // Read-only data of the patient (kept in the patient's record, not duplicated here), in one line
    function patientData(record) {
        const p = record.patient || {};
        const age = State.calculateAge(p.dateOfBirth);
        const addr = p.address || {};
        const parts = [
            `${p.firstName || ''} ${p.lastName || ''}`.trim(),
            age != null ? `${age} años${p.dateOfBirth ? ` (${UI.formatDate(p.dateOfBirth)})` : ''}` : '',
            p.gender ? UI.label('gender', p.gender) : '',
            p.phone, p.email, [addr.street, addr.city].filter(Boolean).join(', ')
        ].filter(Boolean);
        return `<div class="anam-patient anam-field--wide">
            <span>${parts.map((t, i) => (i ? esc(t) : `<strong>${esc(t)}</strong>`)).join(' · ')}</span>
            <button type="button" class="btn btn--secondary btn--sm" data-action="edit-patient" data-patient-id="${esc(p.id)}">Editar datos</button>
        </div>`;
    }

    const sectionsFor = (female) => AnamnesisSchema.SECTIONS.filter(section => !section.femaleOnly || female);

    // Whole form: one block per section, in the Word's order. Gineco only for women.
    function html(record, { clinical, female }) {
        return sectionsFor(female).map(section => `
            <section class="anam-section" id="anam-s-${section.id}" data-section="${section.id}">
                <header class="anam-section__head">
                    <h5>${esc(section.title)}</h5>
                    ${section.fillNo ? '<button type="button" class="btn btn--secondary btn--sm" data-anam="fill-no" title="Marca «No» en todo lo que quedó sin responder de esta sección">Resto: No</button>' : ''}
                </header>
                <div class="anam-grid${section.layout ? ` anam-grid--${section.layout}` : ''}">
                    ${section.fields.map(field => {
                        if (field.type === 'patientData') return patientData(record);
                        if (field.type === 'clinical') return `<div class="anam-clinical anam-field--wide" data-types="${field.types.join(',')}" data-title="${esc(field.title)}">${clinical(field.types, field.title)}</div>`;
                        return fieldHtml(field, record);
                    }).join('')}
                </div>
            </section>`).join('');
    }

    // Index of sections with their progress (filled by progress())
    function nav(female) {
        return sectionsFor(female).map(s =>
            `<button type="button" class="anam-nav__item" data-anam="go" data-section="${s.id}">${esc(s.nav || s.title)}<span class="anam-nav__count"></span></button>`).join('');
    }

    // After drawing: the dates' hidden inputs get their data-k
    function bind(root) {
        root.querySelectorAll('[data-date-k]').forEach(span => {
            const hidden = span.querySelector('[data-date-iso]');
            if (hidden) hidden.dataset.k = span.dataset.dateK;
        });
        root.querySelectorAll('input[type="radio"]').forEach(r => { r.dataset.was = r.checked ? '1' : ''; });
    }

    // A click on the chosen pill clears the answer (a radio cannot be unticked otherwise)
    function toggleRadio(radio) {
        if (radio.dataset.was === '1') radio.checked = false;
        radio.form?.querySelectorAll(`input[name="${radio.name}"]`).forEach(r => { r.dataset.was = r.checked ? '1' : ''; });
    }

    // Shows each follow-up only while its parent question says "Sí"
    function sync(root) {
        root.querySelectorAll('[data-when]').forEach(el => {
            const parent = root.querySelector(`select[data-k="${el.dataset.when}"]`);
            el.hidden = !(parent && parent.value === 'si');
        });
    }

    const answered = (q) => !!q.querySelector('input[type="radio"]:checked, input[type="checkbox"]:checked')
        || [...q.querySelectorAll('input[type="text"], input[type="number"], textarea, select')].some(el => !el.closest('[hidden]') && el.value.trim() !== '');

    // { sectionId: { done, total } } over the questions on screen
    function progress(root) {
        const out = {};
        root.querySelectorAll('.anam-section').forEach(section => {
            const questions = [...section.querySelectorAll('.anam-q')].filter(q => !q.hidden);
            out[section.dataset.section] = { done: questions.filter(answered).length, total: questions.length };
        });
        return out;
    }

    // "No" on every Sí/No of the section that is still unanswered
    function fillNo(section) {
        section.querySelectorAll('.anam-q:not([hidden]) select[data-yn]').forEach(select => {
            if (!select.value) select.value = 'no';
        });
    }

    // The answers as the server takes them: the anamnesis record and the patient's activity
    function collect(root) {
        const data = {};
        const patient = {};
        root.querySelectorAll('[data-k]').forEach(el => {
            if (el.type === 'radio' && !el.checked) return;
            const target = el.dataset.store === 'patient' ? patient : data;
            let value;
            if (el.matches('select[data-yn]') && !el.value) return;
            if (el.dataset.kind === 'bool') value = el.value === 'si';
            else if (el.type === 'radio') value = el.value;
            else if (el.type === 'checkbox') value = el.checked;
            else if (el.type === 'number') value = el.value === '' ? null : Number(el.value);
            else value = el.value.trim();
            AnamnesisSchema.setAt(target, el.dataset.k.replace(/^physicalActivity\./, ''), value);
        });
        return { data, physicalActivity: Object.keys(patient).length ? patient : undefined };
    }

    return { html, nav, bind, sync, toggleRadio, progress, fillNo, collect };
})();
