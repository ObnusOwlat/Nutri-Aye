/**
 * anamnesis.js - "Anamnesis" tab of the patient profile: the clinical history in the Word's
 * order. The form and the patient's physical activity are saved together. Allergies,
 * conditions and medication are edited in their own lists (Conditions), which the planner
 * reads; this tab never copies them. Only clinical staff see it (the tab is hidden otherwise).
 * What was typed and not saved survives a change of tab; leaving the page asks first.
 */
const Anamnesis = (function() {
    let patientId = null;
    let element = null;
    let saved = null;   // the last record the server gave: what the PDF prints
    let dirty = false;

    const enc = encodeURIComponent;
    const form = () => element?.querySelector('.anamnesis__form');

    async function render(id, el) {
        // Back on the tab with unsaved answers: keep them, only the clinical lists are refreshed
        if (dirty && id === patientId && el === element && form()) return refreshClinical();
        patientId = id;
        element = el;
        dirty = false;
        if (!el || !id) return;
        el.innerHTML = '<p class="text-muted">Cargando anamnesis...</p>';
        try {
            saved = await State._api('GET', `/api/patients/${enc(id)}/anamnesis`);
            draw();
        } catch (error) {
            el.innerHTML = `<p class="text-muted">${UI.escapeHtml(error.message)}</p>`;
        }
    }

    // A history never saved starts with today's date and the user who is filling it
    function withDefaults(record) {
        if (record.updatedAt) return record;
        const data = { ...record.data };
        if (!data.fecha) data.fecha = State._today();
        if (!data.realizadaPor) data.realizadaPor = Auth.current()?.user?.name || '';
        return { ...record, data };
    }

    function draw() {
        const female = saved.patient.gender === 'female';
        element.innerHTML = `
            <div class="anamnesis">
                <div class="anamnesis__head">
                    <div>
                        <h4>Historia clínica nutricional</h4>
                        <small class="text-muted">${saved.updatedAt ? `Última edición: ${UI.formatDate(saved.updatedAt)}` : 'Todavía no se cargó'}</small>
                    </div>
                    <p class="anam-hint">Con el teclado: <kbd>S</kbd> Sí · <kbd>N</kbd> No · <kbd>Tab</kbd> siguiente campo · <kbd>Mayús</kbd>+<kbd>Tab</kbd> anterior</p>
                    <div class="anamnesis__actions">
                        <button type="button" class="btn btn--secondary btn--sm" data-anam="history">Registro de cambios</button>
                        <button type="button" class="btn btn--secondary btn--sm" data-anam="print">Imprimir PDF</button>
                    </div>
                </div>
                <nav class="anam-nav" aria-label="Secciones de la anamnesis">${AnamnesisForm.nav(female)}</nav>
                <form class="anamnesis__form" novalidate>
                    ${AnamnesisForm.html(withDefaults(saved), { female, clinical: (types, title) => Conditions.html(patientId, types, title) })}
                </form>
                <div class="anamnesis__bar">
                    <span class="anamnesis__status" role="status"></span>
                    <button type="button" class="btn btn--primary" data-anam="save">Guardar anamnesis</button>
                </div>
            </div>`;
        AnamnesisForm.bind(form());
        setDirty(false);
        update();
        measure();
    }

    // The bar sticks right under the app's header, and a section jumped to lands right under the bar
    function measure() {
        const root = element?.querySelector('.anamnesis');
        if (!root) return;
        const header = document.querySelector('.header');
        const bar = root.querySelector('.anam-nav');
        root.style.setProperty('--anam-top', `${header && getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0}px`);
        root.style.setProperty('--anam-head', `${bar.offsetHeight + 12}px`);
    }

    // Progress of each section in the index, and the total next to the save button
    function update() {
        const progress = AnamnesisForm.progress(form());
        let done = 0;
        let total = 0;
        element.querySelectorAll('.anam-nav__item').forEach(item => {
            const p = progress[item.dataset.section] || { done: 0, total: 0 };
            done += p.done;
            total += p.total;
            item.classList.toggle('is-complete', p.total > 0 && p.done === p.total);
            item.classList.toggle('is-started', p.done > 0 && p.done < p.total);
            item.querySelector('.anam-nav__count').textContent = p.total ? `${p.done}/${p.total}` : '';
        });
        const status = element.querySelector('.anamnesis__status');
        status.textContent = `${dirty ? 'Cambios sin guardar' : 'Sin cambios pendientes'} · ${done} de ${total} respondidas`;
        status.classList.toggle('is-dirty', dirty);
    }

    function setDirty(value) {
        dirty = value;
    }

    function changed(e) {
        if (!form()?.contains(e.target)) return;
        if (e.target.matches?.('select[data-yn]')) AnamnesisForm.sync(form());
        setDirty(true);
        update();
    }

    // Allergies, conditions and medication changed: redraw only their lists, the form keeps what was typed
    function refreshClinical() {
        if (!element || !patientId) return;
        element.querySelectorAll('.anam-clinical').forEach(block => {
            block.innerHTML = Conditions.html(patientId, block.dataset.types.split(','), block.dataset.title);
        });
    }

    async function save(button) {
        if (!DateField.validate(form())) return UI.toastError('Revisá las fechas marcadas');
        const { data, physicalActivity } = AnamnesisForm.collect(form());
        button.disabled = true;
        try {
            saved = await State._api('PUT', `/api/patients/${enc(patientId)}/anamnesis`, { data, physicalActivity });
            // The activity lives in the patient's record: refresh it so the header and the planner see it
            if (physicalActivity) await State.refreshPatient(patientId);
            UI.toastSuccess('Anamnesis guardada');
            const top = window.scrollY;
            draw();
            window.scrollTo(0, top);
        } catch (error) {
            UI.toastError(error.message);
            button.disabled = false;
        }
    }

    function openPrint() {
        const patient = State.getPatient(patientId);
        if (!patient) return;
        if (dirty) UI.toastWarning('El PDF sale con lo último guardado. Guardá primero para incluir los cambios.');
        PrintDialog.open({ title: 'Imprimir anamnesis', docs: [AnamnesisPrint.doc({ patient, record: saved })] });
    }

    function openHistory() {
        document.querySelector('.patient-tabs__tab[data-tab="history"]')?.click();
    }

    document.addEventListener('click', (e) => {
        if (!element?.contains(e.target)) return;
        if (e.target.matches?.('.anamnesis__form input[type="radio"]')) {
            AnamnesisForm.toggleRadio(e.target);
            if (!e.target.checked) changed(e);   // cleared: no change event comes
            return;
        }
        const button = e.target.closest('[data-anam]');
        if (!button) return;
        const action = button.dataset.anam;
        if (action === 'save') save(button);
        if (action === 'print') openPrint();
        if (action === 'history') openHistory();
        if (action === 'go') element.querySelector(`#anam-s-${button.dataset.section}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (action === 'fill-no') {
            AnamnesisForm.fillNo(button.closest('.anam-section'));
            AnamnesisForm.sync(form());
            setDirty(true);
            update();
        }
    });
    document.addEventListener('input', changed);
    document.addEventListener('change', changed);
    document.addEventListener('conditions:changed', refreshClinical);
    window.addEventListener('resize', measure);
    window.addEventListener('beforeunload', (e) => {
        if (dirty && form()?.isConnected) { e.preventDefault(); e.returnValue = ''; }
    });

    return { render };
})();
