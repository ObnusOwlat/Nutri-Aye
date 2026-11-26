/**
 * patient-profile.js - Patient profile: header, tabs and overview
 */

const PatientProfile = (function() {
    let currentPatientId = null;
    let patientProfile = null;

    function init() {
        patientProfile = document.getElementById('patient-profile');
        document.getElementById('btn-back-to-list')?.addEventListener('click', close);

        patientProfile?.querySelectorAll('.patient-tabs__tab').forEach(tab => {
            tab.addEventListener('click', (e) => switchTab(e.target.dataset.tab));
        });

        // Header buttons (Print, Edit, Export)
        patientProfile?.addEventListener('click', (e) => {
            const link = e.target.closest('[data-go-tab]');
            if (link) switchTab(link.dataset.goTab);
            const button = e.target.closest('[data-action]');
            if (!button) return;
            if (button.dataset.action === 'edit-patient') PatientForm.showEditModal(button.dataset.patientId);
            if (button.dataset.action === 'export-patient') Patients.exportPatient(button.dataset.patientId);
        });

        // Keep the open profile up to date after an edit
        State.subscribe('patients:updated', () => {
            const patient = currentPatientId && State.getPatient(currentPatientId);
            if (patient) renderProfileHeader(patient);
        });
    }

    function open(id, tab = 'overview') {
        const patient = State.getPatient(id);
        if (!patient) {
            UI.toastError('Ese paciente ya no existe');
            return;
        }
        currentPatientId = id;
        // The clinical history is for clinical staff only (the server refuses it to the front desk too)
        const clinical = canSeeClinical();
        patientProfile?.querySelector('[data-tab="anamnesis"]')?.toggleAttribute('hidden', !clinical);
        if (!clinical && tab === 'anamnesis') tab = 'overview';
        document.getElementById('patients-list-container')?.classList.add('hidden');
        patientProfile?.classList.remove('hidden');
        renderProfileHeader(patient);
        switchTab(tab);
    }

    function close() {
        currentPatientId = null;
        patientProfile?.classList.add('hidden');
        document.getElementById('patients-list-container')?.classList.remove('hidden');
    }

    const getCurrentId = () => currentPatientId;
    const canSeeClinical = () => ['admin', 'nutricionista'].includes(Auth.current()?.role);

    /**
     * Render profile header
     */
    function renderProfileHeader(patient) {
        const header = patientProfile?.querySelector('.patient-profile__header');
        if (!header) return;

        const latestMetrics = State.getLatestMetrics(patient.id);
        const age = State.calculateAge(patient.dateOfBirth);
        const bmi = latestMetrics?.bmi;
        const bmiCategory = latestMetrics?.bmiCategory;

        header.innerHTML = `
            <div class="patient-profile__avatar">
                ${patient.firstName?.[0] || '?'}${patient.lastName?.[0] || ''}
            </div>
            <div class="patient-profile__info">
                <h2 class="patient-profile__name">${UI.escapeHtml(patient.firstName)} ${UI.escapeHtml(patient.lastName)}</h2>
                <p class="patient-profile__meta">
                    ${age ? `${age} años` : ''}
                    ${patient.gender ? `• ${UI.label('gender', patient.gender)}` : ''}
                    ${patient.email ? `• ${UI.escapeHtml(patient.email)}` : ''}
                    ${patient.phone ? `• ${UI.escapeHtml(patient.phone)}` : ''}
                </p>
                <div class="patient-profile__stats">
                    ${latestMetrics ? `
                        <div class="patient-profile__stat">
                            <span class="patient-profile__stat-value">${UI.formatDecimal(latestMetrics.weight, 1) || '-'}</span>
                            <span class="patient-profile__stat-label">Peso (kg)</span>
                        </div>
                        <div class="patient-profile__stat">
                            <span class="patient-profile__stat-value patient-profile__stat-value--bmi${bmiCategory ? ` bmi--${bmiCategory}` : ''}">${UI.formatDecimal(bmi, 1) || '-'}</span>
                            <span class="patient-profile__stat-label">IMC (${bmiCategory ? UI.label('bmiCategory', bmiCategory) : '-'})</span>
                        </div>
                        ${latestMetrics.height ? `
                            <div class="patient-profile__stat">
                                <span class="patient-profile__stat-value">${latestMetrics.height}</span>
                                <span class="patient-profile__stat-label">Talla (cm)</span>
                            </div>
                        ` : ''}
                    ` : `
                        <p class="text-muted">Todavía no hay mediciones</p>
                    `}
                </div>
            </div>
            <div class="patient-profile__actions">
                <button class="btn btn--primary" data-action="edit-patient" data-patient-id="${patient.id}">Editar paciente</button>
                <button class="btn btn--secondary" data-action="export-patient" data-patient-id="${patient.id}">Exportar</button>
            </div>
        `;
    }

    function switchTab(tabName) {
        if (!currentPatientId) return;

        patientProfile?.querySelectorAll('.patient-tabs__tab').forEach(tab => {
            tab.classList.toggle('active', tab.dataset.tab === tabName);
        });
        patientProfile?.querySelectorAll('.patient-tab-content').forEach(content => {
            content.classList.toggle('active', content.dataset.tab === tabName);
        });

        const renderers = {
            overview: () => loadOverviewTab(State.getPatient(currentPatientId)),
            metrics: () => Metrics.render(currentPatientId),
            anamnesis: () => Anamnesis.render(currentPatientId, patientProfile.querySelector('.patient-tab-content[data-tab="anamnesis"]')),
            evaluation: () => PatientEvaluation.render(currentPatientId, patientProfile.querySelector('.patient-tab-content[data-tab="evaluation"]')),
            plans: () => PatientPlan.render(currentPatientId),
            progress: () => renderFollowUp(currentPatientId),
            billing: () => PatientBilling.render(currentPatientId, patientProfile.querySelector('.patient-tab-content[data-tab="billing"]')),
            history: () => PatientHistory.render(currentPatientId, patientProfile.querySelector('.patient-tab-content[data-tab="history"]'))
        };
        renderers[tabName]?.();
    }

    /**
     * Seguimiento tab: the check-ins, then the progression suggestions and the training sessions.
     * Progress.render rewrites the tab, so the blocks are added after it.
     */
    function renderFollowUp(patientId) {
        Progress.render(patientId);
        const content = patientProfile?.querySelector('.patient-tab-content[data-tab="progress"]');
        if (!content) return;
        PatientProgression.mount(content, patientId);
        PatientWorkouts.mount(content, patientId);
    }

    /**
     * Load overview tab content
     */
    function loadOverviewTab(patient) {
        const content = patientProfile?.querySelector('.patient-tab-content[data-tab="overview"]');
        if (!content) return;

        const latestMetrics = State.getLatestMetrics(patient.id);
        const conditions = State.getPatientConditions(patient.id);
        const activePlan = State.getActivePlan(patient.id);
        const allergies = State.getAllergies(patient.id);

        content.innerHTML = `
            <div class="patient-overview">
                <div class="patient-overview__section">
                    <h4>Datos de contacto</h4>
                    <dl class="patient-info-list">
                        ${patient.email ? `<dt>Email:</dt><dd>${UI.escapeHtml(patient.email)}</dd>` : ''}
                        ${patient.phone ? `<dt>Teléfono:</dt><dd>${UI.escapeHtml(patient.phone)}</dd>` : ''}
                        ${patient.address?.city ? `<dt>Ciudad:</dt><dd>${UI.escapeHtml(patient.address.city)}</dd>` : ''}
                    </dl>
                </div>

                ${allergies.length > 0 ? `
                    <div class="patient-overview__section patient-overview__section--warning">
                        <h4>Alergias e intolerancias</h4>
                        <ul class="patient-allergies">
                            ${allergies.map(a => `
                                <li class="severity-${a.severity}">
                                    <strong>${UI.escapeHtml(a.name)}</strong>
                                    ${a.dietaryNotes ? `- ${UI.escapeHtml(a.dietaryNotes)}` : ''}
                                </li>
                            `).join('')}
                        </ul>
                    </div>
                ` : ''}

                ${canSeeClinical() ? `<p><button type="button" class="btn btn--secondary btn--sm" data-go-tab="anamnesis">Abrir anamnesis (alergias, condiciones y medicación)</button></p>` : ''}

                ${conditions.filter(c => c.type === 'condition').length > 0 ? `
                    <div class="patient-overview__section">
                        <h4>Condiciones médicas</h4>
                        <ul class="patient-conditions">
                            ${conditions.filter(c => c.type === 'condition').map(c => `
                                <li>
                                    <strong>${UI.escapeHtml(c.name)}</strong>
                                    <span class="severity-${c.severity}">${UI.label('severity', c.severity)}</span>
                                    ${c.dietaryNotes ? `<br><small>${UI.escapeHtml(c.dietaryNotes)}</small>` : ''}
                                </li>
                            `).join('')}
                        </ul>
                    </div>
                ` : ''}

                ${activePlan ? `
                    <div class="patient-overview__section patient-overview__section--success">
                        <h4>Plan de alimentación activo</h4>
                        <p><strong>${UI.escapeHtml(activePlan.name)}</strong></p>
                        <p>Objetivo: ${UI.label('dietGoal', activePlan.dietGoal)} • ${UI.formatNumber(activePlan.dailyTarget)} kcal/día</p>
                        <p>Desde el ${UI.formatDate(activePlan.startDate)}</p>
                    </div>
                ` : `
                    <div class="patient-overview__section">
                        <h4>Plan de alimentación</h4>
                        <p class="text-muted">Sin plan activo. Creá uno en la pestaña "Planes".</p>
                    </div>
                `}

                ${patient.notes ? `
                    <div class="patient-overview__section">
                        <h4>Notas</h4>
                        <p>${UI.escapeHtml(patient.notes)}</p>
                    </div>
                ` : ''}
            </div>
        `;
        PatientPortalAccess.mount(content.querySelector('.patient-overview'), patient.id);
    }

    return { init, open, close, getCurrentId };
})();
