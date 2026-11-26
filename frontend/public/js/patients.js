/**
 * patients.js - Patient list: search, delete, export.
 * The form, profile and billing tab live in patient-form.js,
 * patient-profile.js and patient-billing.js.
 */

const Patients = (function() {
    let patientsList, searchInput, sortSelect;
    let statusFilter = PatientStatusFilter.DEFAULT_FILTER;   // en memoria: al entrar, solo los activos; al recargar vuelve a activos
    const STATUS_LABELS = { all: 'Todos', active: 'Activos', inactive: 'Inactivos', archived: 'Archivados' };
    let searchTimer = null;
    const SORT_KEY = 'nutri-aye.patientSort';
    const SORT_MODES = ['lastName', 'recent'];

    // Preferencia de orden: se recuerda en este navegador; si no se puede leer, vale "Apellido"
    function readSortMode() {
        try {
            const saved = localStorage.getItem(SORT_KEY);
            return SORT_MODES.includes(saved) ? saved : 'lastName';
        } catch {
            return 'lastName';
        }
    }

    function saveSortMode(mode) {
        try { localStorage.setItem(SORT_KEY, mode); } catch { /* sin almacenamiento: no pasa nada */ }
    }

    // "recent" muestra primero los pacientes dados de alta más nuevos; "lastName" ordena por apellido y nombre
    function sortPatients(list, mode) {
        const copy = [...list];
        if (mode === 'recent') return copy.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        return copy.sort((a, b) => (a.lastName || '').localeCompare(b.lastName || '', 'es') || (a.firstName || '').localeCompare(b.firstName || '', 'es'));
    }

    function init() {
        patientsList = document.getElementById('patients-list');
        searchInput = document.getElementById('patient-search');
        sortSelect = document.getElementById('patient-sort');
        if (sortSelect) {
            sortSelect.value = readSortMode();
            sortSelect.addEventListener('change', () => {
                saveSortMode(sortSelect.value);
                renderPatientsList(searchInput?.value || '');
            });
        }

        document.getElementById('btn-add-patient')?.addEventListener('click', PatientForm.showAddModal);
        searchInput?.addEventListener('input', (e) => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => renderPatientsList(e.target.value), 300);
        });
        patientsList?.addEventListener('click', handleListClick);
        patientsList?.addEventListener('keydown', handleListKeydown);
        State.subscribe('patients:updated', () => renderPatientsList(searchInput?.value || ''));

        PatientProfile.init();
        renderPatientsList();
    }

    // Una fila abre la ficha; Editar y Dar de baja actúan sin abrirla
    function handleListKeydown(e) {
        if (e.target.classList?.contains('pt-row') && e.target.dataset.id && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            PatientProfile.open(e.target.dataset.id);
        }
    }

    function handleListClick(e) {
        const card = e.target.closest('.pt-row[data-id]');
        if (!card || card.classList.contains('pt-row--head')) return;
        const id = card.dataset.id;

        if (e.target.closest('.btn-edit')) {
            PatientForm.showEditModal(id);
        } else if (e.target.closest('.btn-delete')) {
            showDeleteConfirmation(id);
        } else {
            PatientProfile.open(id);
        }
    }

    /**
     * Render patients list
     */
    // Botones «Todos / Activos / Inactivos / Archivados» con su contador (cuentan la búsqueda actual)
    function renderStatusFilters(all) {
        const box = document.getElementById('patient-status-filters');
        if (!box) return;
        const counts = PatientStatusFilter.countByStatus(all);
        box.innerHTML = PatientStatusFilter.FILTERS.map(f => `
            <button type="button" class="btn btn--sm ${f === statusFilter ? 'btn--primary' : 'btn--secondary'}"
                    data-status-filter="${f}" aria-pressed="${f === statusFilter}">
                ${STATUS_LABELS[f]} <span class="text-muted">${counts[f]}</span>
            </button>`).join('');
        box.querySelectorAll('[data-status-filter]').forEach(btn => btn.addEventListener('click', () => {
            statusFilter = btn.dataset.statusFilter;
            renderPatientsList(searchInput?.value || '');
        }));
    }

    function renderPatientsList(searchQuery = '') {
        const all = State.searchPatients(searchQuery);
        renderStatusFilters(all);
        const patients = sortPatients(PatientStatusFilter.filterByStatus(all, statusFilter), readSortMode());

        if (patients.length === 0) {
            const empty = PatientStatusFilter.emptyState({ filter: statusFilter, search: searchQuery, counts: PatientStatusFilter.countByStatus(all) });
            patientsList.innerHTML = `
                <div class="empty-state">
                    <div class="empty-state__icon"></div>
                    <p class="empty-state__text">${UI.escapeHtml(empty.title)}</p>
                    ${empty.hint ? `<p class="empty-state__hint">${UI.escapeHtml(empty.hint)}</p>` : ''}
                </div>
            `;
            return;
        }

        const head = `
            <div class="pt-row pt-row--head" role="row">
                <span class="pt-cell" role="columnheader">Paciente</span>
                <span class="pt-cell pt-num" role="columnheader">Edad</span>
                <span class="pt-cell" role="columnheader">Sexo</span>
                <span class="pt-cell pt-num" role="columnheader">Peso</span>
                <span class="pt-cell pt-num" role="columnheader">IMC</span>
                <span class="pt-cell" role="columnheader">Último registro</span>
                <span class="pt-cell pt-cell--actions" role="columnheader"><span class="sr-only">Acciones</span></span>
            </div>`;
        const rows = patients.map(patient => {
            const r = PatientRow.rowData({
                patient,
                age: State.calculateAge(patient.dateOfBirth),
                sexLabel: patient.gender ? UI.label('gender', patient.gender) : null,
                latestMetrics: State.getLatestMetrics(patient.id),
                activePlan: State.getActivePlan(patient.id),
                lastRecordDate: patient.lastRecordDate,
                stale: PatientRecency.staleLabel(patient, State._today())   // solo etiqueta: no cambia el estado
            });
            const name = UI.escapeHtml(r.name);
            return `
            <div class="pt-row" role="row" tabindex="0" data-id="${patient.id}" aria-label="Abrir la ficha de ${name}">
                <span class="pt-cell pt-cell--name" role="cell">
                    <span class="pt-avatar" aria-hidden="true">${UI.escapeHtml(r.initials)}</span>
                    <span class="pt-name-block">
                        <span class="pt-name">${name}</span>
                        ${r.email ? `<span class="pt-email">${UI.escapeHtml(r.email)}</span>` : ''}
                    </span>
                    ${r.planActive ? '<span class="pt-tag">Plan activo</span>' : ''}
                </span>
                <span class="pt-meta">
                <span class="pt-cell pt-num" role="cell" data-label="Edad">${UI.escapeHtml(r.age)}</span>
                <span class="pt-cell" role="cell" data-label="Sexo">${UI.escapeHtml(r.sex)}</span>
                <span class="pt-cell pt-num" role="cell" data-label="Peso">${r.weight}</span>
                <span class="pt-cell pt-num" role="cell" data-label="IMC">${r.bmi}</span>
                <span class="pt-cell pt-cell--last" role="cell" data-label="Último registro">
                    <span>${r.lastRecord}</span>
                    ${r.stale ? `<span class="pt-stale">${UI.escapeHtml(r.stale)}</span>` : ''}
                </span>
                </span>
                <span class="pt-cell pt-cell--actions" role="cell">
                    <button type="button" class="btn btn--secondary btn--xs btn-edit" data-id="${patient.id}">Editar</button>
                    <button type="button" class="btn btn--quiet-danger btn--xs btn-delete" data-id="${patient.id}">Dar de baja</button>
                </span>
            </div>`;
        }).join('');
        patientsList.innerHTML = `<div class="pt-table" role="table" aria-label="Pacientes">${head}${rows}</div>`;
    }

    /**
     * Deactivate in the server (nothing is deleted; the patient can be reactivated)
     */
    function showDeleteConfirmation(id) {
        const patient = State.getPatient(id);
        if (!patient) return;

        UI.confirmDanger(
            `¿Dar de baja a ${patient.firstName} ${patient.lastName}? Deja de aparecer en la lista de pacientes y en el planificador. Su historia (mediciones, planes, evaluaciones) queda guardada: no se borra nada.`,
            async () => {
                await State.deletePatient(id);
                UI.toastSuccess('Paciente dado de baja');
                if (PatientProfile.getCurrentId() === id) PatientProfile.close();
            },
            'Dar de baja'
        );
    }

    /**
     * Export patient data
     */
    function exportPatient(id) {
        const data = State.exportPatientData(id);
        if (!data) {
            UI.toastError('Paciente no encontrado');
            return;
        }

        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `paciente_${data.patient.firstName}_${data.patient.lastName}_${CivilDate.today()}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        UI.toastSuccess('Datos del paciente exportados');
    }

    return { init, exportPatient };
})();

document.addEventListener('DOMContentLoaded', () => Patients.init());
