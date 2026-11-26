/**
 * conditions.js - Clinical lists of the anamnesis: allergies and intolerances (with their
 * allergens, used by the planner), current conditions (with the date of diagnosis and the
 * therapy) and medication. Each list is drawn by html() inside the anamnesis tab; a change
 * fires 'conditions:changed' so the tab redraws only these lists, never the form.
 */
const Conditions = (function() {
    // Allergens to choose for allergies/intolerances (GET /api/allergens, once)
    let allergenList = null;
    const loadAllergens = () => allergenList
        ? Promise.resolve(allergenList)
        : State._api('GET', '/api/allergens').then(list => (allergenList = list)).catch(() => (allergenList = []));
    const ALLERGY_TYPES = ['allergy', 'intolerance'];
    const allergenLabel = (id) => allergenList?.find(a => a.id === id)?.short || id;
    let currentPatientId = null;

    const changed = () => document.dispatchEvent(new CustomEvent('conditions:changed', { detail: { patientId: currentPatientId } }));

    // One list: the conditions of the given types, with the button to add one (default type = first)
    function html(patientId, types, title) {
        currentPatientId = patientId;
        if (!allergenList && types.some(t => ALLERGY_TYPES.includes(t))) loadAllergens().then(changed);
        const list = State.getPatientConditions(patientId).filter(c => types.includes(c.type));
        return `
            <div class="conditions-section">
                <div class="conditions-section__header">
                    <h5>${UI.escapeHtml(title)}</h5>
                    <button type="button" class="btn btn--primary btn--sm btn-add-condition" data-type="${types[0]}">+ Agregar</button>
                </div>
                ${list.length ? renderList(list) : '<p class="text-muted">Sin registros</p>'}
            </div>`;
    }

    function renderList(conditions) {
        return `<div class="conditions-list">${conditions.map(c => `
            <div class="condition-card severity-${c.severity}" data-id="${c.id}">
                <div class="condition-card__header">
                    <span class="condition-card__name">${UI.escapeHtml(c.name)}</span>
                    <span class="condition-card__severity severity-${c.severity}">${UI.label('severity', c.severity)}</span>
                </div>
                ${c.allergens?.length ? `<div class="condition-card__allergens">${c.allergens.map(a => `<span class="allergen-chip">${UI.escapeHtml(allergenLabel(a))}</span>`).join('')}</div>` : ''}
                ${c.diagnosedAt ? `<div><strong>Diagnóstico:</strong> ${UI.formatDate(c.diagnosedAt)}</div>` : ''}
                ${c.description ? `<p class="condition-card__description">${UI.escapeHtml(c.description)}</p>` : ''}
                ${c.dietaryNotes ? `<div><strong>Notas dietarias:</strong> ${UI.escapeHtml(c.dietaryNotes)}</div>` : ''}
                ${c.medications ? `<div><strong>Terapéutica:</strong> ${UI.escapeHtml(c.medications)}</div>` : ''}
                <div class="condition-card__actions">
                    <button type="button" class="btn btn--secondary btn--sm btn-edit-condition" data-id="${c.id}">Editar</button>
                    <button type="button" class="btn btn--quiet-danger btn--sm btn-delete-condition" data-id="${c.id}">Desactivar</button>
                </div>
            </div>
        `).join('')}</div>`;
    }

    async function showAddModal(type) {
        if (!currentPatientId) return;
        await loadAllergens();
        UI.openModal({ title: 'Agregar', content: createForm({ type }), confirmText: 'Agregar', onConfirm: handleSave, size: 'medium' });
    }

    async function showEditModal(id) {
        const c = State.getPatientConditions(currentPatientId).find(x => x.id === id);
        if (!c) return;
        await loadAllergens();
        UI.openModal({ title: 'Editar', content: createForm(c), confirmText: 'Guardar', onConfirm: () => handleSave(id), size: 'medium' });
    }

    // Checkboxes of the 14 allergens, visible for allergies and intolerances
    function allergenPicker(condition) {
        const chosen = new Set(condition.allergens || []);
        const hidden = !ALLERGY_TYPES.includes(condition.type || 'condition');
        return `
            <div class="form-group" id="condition-allergens-group" ${hidden ? 'hidden' : ''}>
                <label class="form-label">Alérgenos <small>(los 14 de declaración obligatoria)</small></label>
                <div class="allergen-picker">
                    ${(allergenList || []).map(a => `<label class="allergen-picker__item">
                        <input type="checkbox" value="${UI.escapeHtml(a.id)}" ${chosen.has(a.id) ? 'checked' : ''}> ${UI.escapeHtml(a.label)}</label>`).join('')}
                </div>
                <p class="text-muted">Si no marcás ninguno, se deducen del nombre ("Intolerancia a la lactosa" → lácteos). Se cruzan con los alimentos de las recetas y del planificador.</p>
            </div>`;
    }

    function createForm(condition = {}) {
        return `
            <div class="form-group">
                <label class="form-label" for="condition-type">Tipo *</label>
                <select id="condition-type" class="form-select" required>
                    ${State.CONDITION_TYPES.map(t => `<option value="${t}" ${condition.type === t ? 'selected' : ''}>${UI.label('conditionType', t)}</option>`).join('')}
                </select>
            </div>
            <div class="form-group">
                <label class="form-label" for="condition-name">Nombre *</label>
                <input type="text" id="condition-name" class="form-input" value="${UI.escapeHtml(condition.name || '')}" placeholder="Ej.: Enfermedad celíaca, Alergia al maní" required>
            </div>
            ${allergenPicker(condition)}
            <div class="form-group">
                <label class="form-label" for="condition-diagnosed">Fecha de diagnóstico</label>
                <input type="date" id="condition-diagnosed" class="form-input" value="${UI.escapeHtml(condition.diagnosedAt || '')}">
            </div>
            <div class="form-group">
                <label class="form-label" for="condition-severity">Severidad</label>
                <select id="condition-severity" class="form-select">
                    ${State.CONDITION_SEVERITIES.map(s => `<option value="${s}" ${condition.severity === s ? 'selected' : ''}>${UI.label('severity', s)}</option>`).join('')}
                </select>
            </div>
            <div class="form-group">
                <label class="form-label" for="condition-description">Descripción</label>
                <textarea id="condition-description" class="form-input" rows="2">${UI.escapeHtml(condition.description || '')}</textarea>
            </div>
            <div class="form-group">
                <label class="form-label" for="condition-dietary">Notas dietarias</label>
                <textarea id="condition-dietary" class="form-input" rows="2">${UI.escapeHtml(condition.dietaryNotes || '')}</textarea>
            </div>
            <div class="form-group">
                <label class="form-label" for="condition-medications">Terapéutica o medicación</label>
                <textarea id="condition-medications" class="form-input" rows="2">${UI.escapeHtml(condition.medications || '')}</textarea>
            </div>
        `;
    }

    async function handleSave(existingId) {
        const data = {
            type: document.getElementById('condition-type')?.value,
            name: document.getElementById('condition-name')?.value.trim(),
            diagnosedAt: document.getElementById('condition-diagnosed')?.value || null,
            severity: document.getElementById('condition-severity')?.value,
            description: document.getElementById('condition-description')?.value.trim(),
            dietaryNotes: document.getElementById('condition-dietary')?.value.trim(),
            medications: document.getElementById('condition-medications')?.value.trim()
        };
        if (ALLERGY_TYPES.includes(data.type)) {
            const checked = [...document.querySelectorAll('#condition-allergens-group input:checked')].map(i => i.value);
            if (checked.length || existingId) data.allergens = checked.length ? checked : undefined;
        } else data.allergens = [];
        if (!data.name) { UI.toastError('El nombre es obligatorio'); return false; }
        try {
            if (existingId) { await State.updatePatientCondition(existingId, data); UI.toastSuccess('Guardado'); }
            else { await State.addPatientCondition(currentPatientId, data); UI.toastSuccess('Agregado'); }
            changed();
            return true;
        } catch (e) { UI.toastError(e.message); return false; }
    }

    // Allergen checkboxes only for allergies and intolerances
    document.addEventListener('change', (e) => {
        if (e.target.id !== 'condition-type') return;
        const group = document.getElementById('condition-allergens-group');
        if (group) group.hidden = !ALLERGY_TYPES.includes(e.target.value);
    });

    document.addEventListener('click', (e) => {
        const add = e.target.closest('.btn-add-condition');
        if (add) showAddModal(add.dataset.type);
        const edit = e.target.closest('.btn-edit-condition');
        if (edit) showEditModal(edit.dataset.id);
        const del = e.target.closest('.btn-delete-condition');
        if (del) {
            const id = del.dataset.id;
            UI.confirmDanger('¿Desactivar este registro?', async () => { await State.deletePatientCondition(id); UI.toastSuccess('Desactivado'); changed(); });
        }
    });

    return { html };
})();
