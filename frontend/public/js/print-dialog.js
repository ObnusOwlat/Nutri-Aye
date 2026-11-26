/**
 * print-dialog.js - The "Imprimir" window: choose a document and its options,
 * then print it. Each document is { id, label, options: [keys], cycle?: bool, build(opts) },
 * where build returns { title, html } or throws with the reason (e.g. an
 * empty week). The chosen options are remembered per browser. With a patient's
 * cycle of more than one week, «Esta semana» / «Todas las semanas» is asked for
 * the documents that have it (opts.scope: 'week' | 'all').
 */

const PrintDialog = (function() {
    const esc = (v) => UI.escapeHtml(v ?? '');
    const KEY = 'nutri-aye.printOptions';
    const SCOPE_KEY = 'nutri-aye.printScope';
    const OPTIONS = {
        calories: { label: 'Mostrar calorías', hint: 'kcal y macronutrientes' },
        recipes: { label: 'Incluir recetario', hint: 'cada receta de la semana, con alimentos y preparación' },
        notes: { label: 'Incluir notas de las recetas', hint: 'revisalas antes: pueden tener referencias internas' },
        shopping: { label: 'Incluir lista de compras', hint: 'los alimentos de la semana, sumados' }
    };
    const defaults = { calories: false, recipes: true, notes: false, shopping: true };

    function readOptions() {
        try { return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...defaults }; }
    }
    function writeOptions(opts) {
        try { localStorage.setItem(KEY, JSON.stringify(opts)); } catch { /* private window: not remembered */ }
    }
    function readScope() {
        try { return localStorage.getItem(SCOPE_KEY) === 'all' ? 'all' : 'week'; } catch { return 'week'; }
    }
    function writeScope(scope) {
        try { localStorage.setItem(SCOPE_KEY, scope); } catch { /* private window: not remembered */ }
    }

    // cycle: { weeks, current, unsaved } from PrintCycle.forPatient, when the patient has more than one week
    function scopeFieldset(cycle) {
        if (!cycle || !PrintCycle.hasCycle(cycle.weeks)) return '';
        const scope = readScope();
        return `<fieldset class="print-dialog__scope" data-scope-group hidden>
                <legend class="form-label">Semanas</legend>
                <label><input type="radio" name="scope" value="week" ${scope === 'week' ? 'checked' : ''}> ${cycle.fromTemplate ? 'Esta plantilla' : `Esta semana (semana ${cycle.current})`}</label>
                <label><input type="radio" name="scope" value="all" ${scope === 'all' ? 'checked' : ''}> Todas las semanas (${cycle.weeks.length})</label>
                ${cycle.unsaved ? '<p class="text-muted">La semana en pantalla tiene cambios sin guardar: se imprime como está en pantalla.</p>' : ''}
            </fieldset>`;
    }

    async function open({ title = 'Imprimir', docs, cycle = null }) {
        await PrintBranding.load();
        const opts = readOptions();
        const optionKeys = [...new Set(docs.flatMap(d => d.options || []))];
        UI.openModal({
            title,
            content: `
                <form class="print-dialog">
                    <fieldset class="print-dialog__docs" ${docs.length === 1 ? 'hidden' : ''}>
                        <legend class="form-label">Documento</legend>
                        ${docs.map((d, i) => `<label><input type="radio" name="doc" value="${esc(d.id)}" ${i === 0 ? 'checked' : ''}> ${esc(d.label)}</label>`).join('')}
                    </fieldset>
                    ${scopeFieldset(cycle)}
                    ${optionKeys.length ? `<fieldset class="print-dialog__opts"><legend class="form-label">Opciones</legend>
                        ${optionKeys.map(k => `<label data-opt="${k}"><input type="checkbox" name="${k}" ${opts[k] ? 'checked' : ''}>
                            ${esc(OPTIONS[k].label)} <small class="text-muted">${esc(OPTIONS[k].hint || '')}</small></label>`).join('')}
                    </fieldset>` : ''}
                    <p class="text-muted print-dialog__hint">En la ventana de impresión elegí «Guardar como PDF» para mandarlo por correo o WhatsApp.</p>
                </form>`,
            confirmText: 'Imprimir',
            onOpen: () => syncOptions(docs),
            onConfirm: () => confirm(docs, optionKeys, cycle)
        });
        document.querySelector('.print-dialog')?.addEventListener('change', () => syncOptions(docs));
        syncOptions(docs);
    }

    const chosen = (docs) => docs.find(d => d.id === document.querySelector('.print-dialog [name=doc]:checked')?.value) || docs[0];

    // Only the options of the chosen document are shown; the notes go with the recetario. The week choice only for the documents that have it
    function syncOptions(docs) {
        const doc = chosen(docs);
        const form = document.querySelector('.print-dialog');
        const noRecetario = (doc.options || []).includes('recipes') && !form?.elements.recipes?.checked;
        document.querySelectorAll('.print-dialog [data-opt]').forEach(el => {
            el.hidden = !(doc.options || []).includes(el.dataset.opt) || (el.dataset.opt === 'notes' && noRecetario);
        });
        document.querySelectorAll('.print-dialog [data-scope-group]').forEach(el => { el.hidden = !doc.cycle; });
    }

    function confirm(docs, optionKeys, cycle) {
        const form = document.querySelector('.print-dialog');
        const opts = { ...readOptions() };
        for (const k of optionKeys) opts[k] = form.elements[k].checked;
        writeOptions(opts);
        const scope = form.elements.scope?.value || 'week';
        writeScope(scope);
        const result = chosen(docs).build({ ...opts, scope }); // throws: the message shows and the window stays open
        setTimeout(() => Print.run(result), 0);                 // after the window closes
        return true;
    }

    // Documents of one patient (patient profile): the loaded week, and her cycle for «Todas las semanas»
    async function openForPatient(patientId) {
        const patient = State.getPatient(patientId);
        if (!patient) return;
        let week = null;
        try {
            week = await State.loadPatientWeek(patientId);
        } catch (error) {
            UI.toastError('No se pudo cargar la semana del paciente: ' + error.message);
        }
        const cycle = await PrintCycle.forPatient(patientId);
        const loaded = State.getLoadedItems(patientId);
        open({
            title: `Imprimir · ${Print.fullName(patient)}`,
            cycle,
            // The week's lists as the server sent them, foods included (3b-2c)
            docs: [PrintPlan.doc({ week, items: loaded?.items, patient, cycle }),
                PrintShopping.doc({ week, items: loaded?.items, patient, cycle }),
                PrintActivity.doc({ plan: State.getLoadedActivity(patientId), patient }),
                PrintProgress.doc(patient), PrintPatient.doc(patient)]
        });
    }

    // Ctrl+P and the header button: the documents of what is on screen, never the screen itself
    function contextual() {
        if (document.querySelector('.print-dialog')) return;
        if (App.currentTab === 'planner') return PrintPlan.fromPlanner();
        const patientId = App.currentTab === 'patients' && PatientProfile.getCurrentId();
        if (patientId) return openForPatient(patientId);
        UI.toastInfo('Para imprimir abrí la ficha de un paciente o el planificador. Las recetas se imprimen con 🖨 en cada una.');
    }

    return { open, openForPatient, contextual };
})();
