/**
 * anamnesis-print.js - "Historia clínica nutricional" as a PDF: the Word form's order, read from
 * AnamnesisSchema. Allergies, conditions and medication come from the patient's own lists (the
 * ones the planner reads), and physical activity from the patient's record. Gineco-obstétricos
 * only for women. "Realizada por" goes at the foot.
 */
const AnamnesisPrint = (function() {
    const esc = (v) => UI.escapeHtml(v ?? '');
    const blank = (v) => v == null || v === '';
    const yn = (v) => (v === true || v === 'si' ? 'Sí' : (v === false || v === 'no' ? 'No' : ''));

    const pairs = (rows) => `<dl class="pdoc-summary">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;

    // The printed text of one field: yes/no, the option's label, a date, or the text itself
    function textOf(field, value) {
        if (field.type === 'yesno') return yn(value);
        if (field.type === 'choice') return esc(AnamnesisSchema.itemName(field, value) || value);
        if (blank(value)) return '';
        if (field.type === 'date') return esc(UI.formatDate(value));
        if (field.type === 'number') return esc(field.unit ? `${value} ${field.unit}` : String(value));
        return esc(String(value));
    }

    const valueOf = AnamnesisSchema.valueOf;
    const shown = (record) => (f) => AnamnesisSchema.shown(f, record);

    // [label, text] for the plain fields of a section that have a value
    function plainRows(section, record) {
        return section.fields
            .filter(f => f.key && f.type !== 'family' && f.type !== 'substances' && f.type !== 'checks' && f.type !== 'note')
            .filter(shown(record))
            .map(f => [f.label, textOf(f, valueOf(f, record))])
            .filter(([, text]) => text !== '');
    }

    const sectionOf = (id) => AnamnesisSchema.SECTIONS.find(s => s.id === id);
    const body = (title, content) => (content ? Print.section(title, content) : '');

    // Patient's own data first (read from the record, not typed again), then the form's fields
    function datos(patient, record) {
        const age = State.calculateAge(patient.dateOfBirth);
        const address = [patient.address?.street, patient.address?.city].filter(Boolean).join(', ');
        const own = [
            ['Nombre completo', esc(Print.fullName(patient))],
            ['Edad', age != null ? esc(`${age} años`) : ''],
            ['Fecha de nacimiento', patient.dateOfBirth ? esc(UI.formatDate(patient.dateOfBirth)) : ''],
            ['Sexo', patient.gender ? esc(UI.label('gender', patient.gender)) : ''],
            ['Teléfono', esc(patient.phone)], ['Correo electrónico', esc(patient.email)], ['Dirección', esc(address)]
        ].filter(([, v]) => v !== '');
        return body('Datos personales y tutor', pairs([...plainRows(sectionOf('datos'), record), ...own]));
    }

    // One row per disease: an X under Sí or No, and the relative who had it
    function familia(record) {
        const data = record.data.familia || {};
        const diseases = [...AnamnesisSchema.FAMILY, ['otras', 'Otras']];
        const rows = diseases.map(([key, label]) => {
            const v = data[key] || {};
            const name = key === 'otras' && v.especificar ? `${label} (${v.especificar})` : label;
            return [esc(name), v.presencia === 'si' ? 'X' : '', v.presencia === 'no' ? 'X' : '', esc(v.parentesco)];
        });
        const observaciones = blank(data.observaciones) ? '' : `<p>${esc(data.observaciones)}</p>`;
        return Print.table([{ label: 'Enfermedad' }, { label: 'Sí' }, { label: 'No' }, { label: 'Parentesco' }], rows) + observaciones;
    }

    function personales(record, patient) {
        const allergies = State.getPatientConditions(patient.id).filter(c => ['allergy', 'intolerance'].includes(c.type));
        const list = allergies.length
            ? Print.table([{ label: 'Alergia o intolerancia' }, { label: 'Tipo' }], allergies.map(c => [esc(c.name), esc(UI.label('conditionType', c.type))]))
            : '<p class="pdoc__muted">Ninguna registrada</p>';
        return body('Antecedentes personales patológicos',
            pairs(plainRows(sectionOf('personales'), record)) + `<h3>Alergias e intolerancias</h3>${list}`);
    }

    function actual(patient) {
        const rows = State.getPatientConditions(patient.id).filter(c => c.type === 'condition')
            .map(c => [esc(c.name), esc(c.diagnosedAt ? UI.formatDate(c.diagnosedAt) : ''), esc(c.medications)]);
        return body('Padecimiento actual y terapéutica', rows.length
            ? Print.table([{ label: 'Padecimiento' }, { label: 'Fecha de diagnóstico' }, { label: 'Terapéutica' }], rows)
            : '<p class="pdoc__muted">Ninguno registrado</p>');
    }

    function medicamentos(record, patient) {
        const meds = AnamnesisSchema.MEDICINES.map(([key, label]) => [esc(label.replace(/^¿|\?$/g, '')), yn(record.data.medicamentos?.[key])]);
        const detail = State.getPatientConditions(patient.id).filter(c => c.type === 'medication');
        const detailHtml = detail.length
            ? Print.table([{ label: 'Medicación' }, { label: 'Detalle' }], detail.map(c => [esc(c.name), esc(c.medications)]))
            : '';
        return body('Uso de medicamentos', Print.table([{ label: 'Uso de' }, { label: 'Respuesta' }], meds) + detailHtml);
    }

    function sustancias(record) {
        const all = record.data.sustancias || {};
        const rows = AnamnesisSchema.SUBSTANCES.map(([key, label]) => {
            const s = all[key] || {};
            return [esc(label), esc(yn(s.presencia)), esc(s.tipo), esc(s.frecuencia), esc(s.cantidad)];
        });
        return body('Consumo de sustancias bioactivas',
            Print.table([{ label: 'Sustancia' }, { label: 'Presencia' }, { label: 'Tipo' }, { label: 'Frecuencia' }, { label: 'Cantidad' }], rows));
    }

    // Menstruation's checks print as the list of the ones ticked, in the form's place
    function gineco(record) {
        const g = record.data.gineco || {};
        const rows = AnamnesisSchema.SECTIONS.find(s => s.id === 'gineco').fields.filter(shown(record)).map(f => (f.type === 'checks'
            ? [f.label, esc(AnamnesisSchema.MENSTRUATION.filter(([k]) => g.menstruacion?.[k]).map(([, l]) => l).join(', '))]
            : [f.label, textOf(f, valueOf(f, record))])).filter(([, t]) => t !== '');
        return body('Antecedentes gineco-obstétricos', rows.length ? pairs(rows) : '<p class="pdoc__muted">Sin datos cargados</p>');
    }

    function actividad(record) {
        return body('Actividad física y deporte', pairs(plainRows(sectionOf('actividad'), record)));
    }

    function dieta(record) {
        const section = sectionOf('dieta');
        const rows = section.fields.filter(f => f.key).filter(shown(record)).map(f => [f.label, textOf(f, valueOf(f, record))]).filter(([, t]) => t !== '');
        return body('Valoración dietética', pairs(rows));
    }

    function bodyOf(patient, record, female) {
        return [
            datos(patient, record),
            body('Motivo de consulta', blank(record.data.motivo) ? '' : `<p>${esc(record.data.motivo)}</p>`),
            body('Antecedentes familiares', familia(record)),
            personales(record, patient),
            actual(patient),
            medicamentos(record, patient),
            sustancias(record),
            female ? gineco(record) : '',
            actividad(record),
            dieta(record)
        ].join('');
    }

    function doc({ patient, record }) {
        const female = patient.gender === 'female';
        const who = record.data.realizadaPor || Auth.current()?.user?.name || '';
        // Patient and activity from the patient's record as it is now (the lists are live)
        const current = { ...record, physicalActivity: State.getPatient(patient.id)?.physicalActivity || record.physicalActivity, conditions: State.getPatientConditions(patient.id) };
        return {
            id: 'anamnesis',
            label: 'Historia clínica nutricional',
            build: () => ({
                title: Print.fileTitle('Historia clínica', patient),
                html: Print.page({
                    title: 'Historia clínica nutricional', patient,
                    body: bodyOf(patient, current, female),
                    legend: `Realizada por: ${who || '—'}`
                })
            })
        };
    }

    return { doc };
})();
