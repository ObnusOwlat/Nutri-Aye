/**
 * patient-form.js - Add/edit patient modal (saved in the server through State)
 */

const PatientForm = (function() {
    function showAddModal() {
        UI.openModal({
            title: 'Nuevo paciente',
            content: createPatientFormHtml(),
            confirmText: 'Agregar paciente',
            size: 'large',
            onConfirm: () => handleSavePatient(null),
            footerSpaceBetween: true
        });
    }

    function showEditModal(id) {
        const patient = State.getPatient(id);
        if (!patient) return;

        UI.openModal({
            title: 'Editar paciente',
            content: createPatientFormHtml(patient),
            confirmText: 'Guardar cambios',
            size: 'large',
            onConfirm: () => handleSavePatient(id),
            footerSpaceBetween: true
        });
    }

    /**
     * Create patient form HTML string
     */
    function createPatientFormHtml(patient = {}) {
        return `
            <div class="patient-form">
                <div class="patient-form__section">
                    <h4 class="patient-form__section-title">Datos básicos</h4>
                    <div class="patient-form__row">
                        <div class="form-group">
                            <label class="form-label" for="patient-firstName">Nombre *</label>
                            <input type="text" id="patient-firstName" class="form-input" 
                                   value="${UI.escapeHtml(patient.firstName || '')}" 
                                   placeholder="Juan" required>
                        </div>
                        <div class="form-group">
                            <label class="form-label" for="patient-lastName">Apellido *</label>
                            <input type="text" id="patient-lastName" class="form-input" 
                                   value="${UI.escapeHtml(patient.lastName || '')}" 
                                   placeholder="Pérez" required>
                        </div>
                    </div>
                    <div class="patient-form__row">
                        <div class="form-group">
                            <label class="form-label" for="patient-email">Email</label>
                            <input type="email" id="patient-email" class="form-input" 
                                   value="${UI.escapeHtml(patient.email || '')}" 
                                   placeholder="juan@ejemplo.com">
                        </div>
                        <div class="form-group">
                            <label class="form-label" for="patient-phone">Teléfono</label>
                            <input type="tel" id="patient-phone" class="form-input" 
                                   value="${UI.escapeHtml(patient.phone || '')}" 
                                   placeholder="0981 123456">
                        </div>
                    </div>
                    <div class="patient-form__row">
                        <div class="form-group">
                            <label class="form-label" for="${DateField.textId('patient-dob')}">Fecha de nacimiento</label>
                            ${DateField.html({ id: 'patient-dob', value: patient.dateOfBirth, kind: 'birth', label: 'La fecha de nacimiento', ariaLabel: 'Fecha de nacimiento' })}
                        </div>
                        <div class="form-group">
                            <label class="form-label" for="patient-gender">Sexo</label>
                            <select id="patient-gender" class="form-select">
                                <option value="">Elegir...</option>
                                ${State.GENDERS.map(g => 
                                    `<option value="${g}" ${patient.gender === g ? 'selected' : ''}>${UI.label('gender', g)}</option>`
                                ).join('')}
                            </select>
                        </div>
                    </div>
                </div>

                <div class="patient-form__section">
                    <h4 class="patient-form__section-title">Dirección</h4>
                    <div class="form-group">
                        <label class="form-label" for="patient-street">Dirección</label>
                        <input type="text" id="patient-street" class="form-input" 
                               value="${UI.escapeHtml(patient.address?.street || '')}" 
                               placeholder="Av. Mcal. López 1234">
                    </div>
                    <div class="patient-form__row">
                        <div class="form-group">
                            <label class="form-label" for="patient-city">Ciudad</label>
                            <input type="text" id="patient-city" class="form-input" 
                                   value="${UI.escapeHtml(patient.address?.city || '')}" 
                                   placeholder="Asunción">
                        </div>
                        <div class="form-group">
                            <label class="form-label" for="patient-zip">Código postal</label>
                            <input type="text" id="patient-zip" class="form-input" 
                                   value="${UI.escapeHtml(patient.address?.zipCode || '')}" 
                                   placeholder="1209">
                        </div>
                    </div>
                </div>

                <details class="patient-form__section" ${hasEmergencyContact(patient) ? 'open' : ''}>
                    <summary class="patient-form__section-title">Contacto de emergencia</summary>
                    <div class="patient-form__row">
                        <div class="form-group">
                            <label class="form-label" for="patient-ec-name">Nombre del contacto</label>
                            <input type="text" id="patient-ec-name" class="form-input" 
                                   value="${UI.escapeHtml(patient.emergencyContact?.name || '')}" 
                                   placeholder="María Pérez">
                        </div>
                        <div class="form-group">
                            <label class="form-label" for="patient-ec-phone">Teléfono del contacto</label>
                            <input type="tel" id="patient-ec-phone" class="form-input" 
                                   value="${UI.escapeHtml(patient.emergencyContact?.phone || '')}" 
                                   placeholder="0981 123456">
                        </div>
                    </div>
                    <div class="form-group">
                        <label class="form-label" for="patient-ec-relation">Parentesco</label>
                        <input type="text" id="patient-ec-relation" class="form-input" 
                               value="${UI.escapeHtml(patient.emergencyContact?.relation || '')}" 
                               placeholder="Cónyuge, madre, padre…">
                    </div>
                </details>

                <div class="patient-form__section">
                    <h4 class="patient-form__section-title">Notas</h4>
                    <div class="form-group">
                        <label class="form-label" for="patient-notes">Notas generales</label>
                        <textarea id="patient-notes" class="form-input" rows="3" 
                                  placeholder="Notas sobre el paciente...">${UI.escapeHtml(patient.notes || '')}</textarea>
                    </div>
                </div>

                <div class="patient-form__section">
                    <h4 class="patient-form__section-title">Estado</h4>
                    <div class="form-group">
                        <label class="form-label" for="patient-status">Estado del paciente</label>
                        <select id="patient-status" class="form-select">
                            <option value="active" ${patient.status === 'active' || !patient.status ? 'selected' : ''}>Activo</option>
                            <option value="inactive" ${patient.status === 'inactive' ? 'selected' : ''}>Inactivo</option>
                            <option value="archived" ${patient.status === 'archived' ? 'selected' : ''}>Archivado</option>
                        </select>
                    </div>
                    <label class="form-checkbox">
                        <input type="checkbox" id="patient-show-calories" ${patient.showCalories === false ? '' : 'checked'}>
                        Mostrar las calorías de las recetas en el portal del paciente
                    </label>
                </div>
            </div>
        `;
    }

    const text = (id) => document.getElementById(id)?.value.trim() || '';
    const number = (id) => parseInt(document.getElementById(id)?.value) || null;
    function hasEmergencyContact(patient) {
        const ec = patient?.emergencyContact;
        return Boolean(ec && (ec.name || ec.phone || ec.relation));
    }

    function readForm() {
        return {
            firstName: text('patient-firstName'),
            lastName: text('patient-lastName'),
            email: text('patient-email'),
            phone: text('patient-phone'),
            dateOfBirth: text('patient-dob') || null,
            gender: text('patient-gender') || null,
            address: { street: text('patient-street'), city: text('patient-city'), zipCode: text('patient-zip') },
            emergencyContact: { name: text('patient-ec-name'), phone: text('patient-ec-phone'), relation: text('patient-ec-relation') },
            notes: text('patient-notes'),
            status: text('patient-status') || 'active',
            showCalories: document.getElementById('patient-show-calories')?.checked ?? true
        };
    }

    async function handleSavePatient(existingId) {
        const data = readForm();
        if (!data.firstName) {
            UI.toastError('El nombre es obligatorio');
            return false;
        }
        if (!data.lastName) {
            UI.toastError('El apellido es obligatorio');
            return false;
        }
        const dobGroup = document.getElementById(DateField.textId('patient-dob'))?.closest('.form-group');
        if (dobGroup && !DateField.validate(dobGroup)) return false;

        try {
            if (existingId) {
                await State.updatePatient(existingId, data);
                UI.toastSuccess('Paciente actualizado');
            } else {
                await State.addPatient(data);
                UI.toastSuccess('Paciente agregado');
            }
            return true;
        } catch (error) {
            UI.toastError(error.message);
            return false;
        }
    }

    return { showAddModal, showEditModal };
})();
