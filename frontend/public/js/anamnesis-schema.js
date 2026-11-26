/**
 * anamnesis-schema.js - The clinical history form ("Historia clínica nutricional") in the
 * Word's order: each section and field with its key, label and type. The tab, the PDF and
 * the history all read it, so they cannot drift apart.
 *   store: 'patient' -> the field lives in the patient's own record (physical activity)
 *   Clinical lists (allergies, conditions, medication) are rendered by Conditions.
 */
const AnamnesisSchema = (function() {
    const FREQUENCY = [
        { v: '1x', l: '1 vez por semana' }, { v: '3x', l: '3 veces por semana' },
        { v: 'diario', l: 'Diario' }, { v: 'casi_no', l: 'Casi no' }
    ];
    const ACTIVITY = [
        { v: 'sedentary', l: 'Sedentario' }, { v: 'light', l: 'Ligera' },
        { v: 'moderate', l: 'Moderada' }, { v: 'active', l: 'Intensa' }
    ];
    // Family history: one row per disease, with yes/no and the relative who had it
    const FAMILY = [
        ['diabetes', 'Diabetes'], ['hipertension', 'Hipertensión'], ['cancer', 'Cáncer'], ['obesidad', 'Obesidad'],
        ['dislipidemias', 'Dislipidemias (especificar)'], ['tiroideos', 'Tiroideos'], ['cardiopatias', 'Cardiopatías'],
        ['renal', 'Enfermedad renal'], ['hepatica', 'Enfermedad hepática'], ['endocrino', 'Endocrino-metabólicas']
    ];
    const MEDICINES = [
        ['suplementos', '¿Suplementos o multivitamínicos?'], ['laxantes', '¿Laxantes?'], ['diureticos', '¿Diuréticos?'],
        ['antiacidos', '¿Antiácidos?'], ['analgesicos', '¿Analgésicos?'], ['antihistaminicos', '¿Antihistamínicos?'],
        ['paraBajarPeso', '¿Medicamentos para bajar de peso?'], ['hipoglucemiantes', '¿Hipoglucemiantes?'],
        ['hipolipemiantes', '¿Hipolipemiantes?']
    ];
    const SUBSTANCES = [['alcohol', 'Alcohol'], ['tabaco', 'Tabaco'], ['cafeina', 'Bebidas con cafeína'], ['drogas', 'Drogas']];
    const MENSTRUATION = [
        ['eumenorrea', 'Eumenorrea'], ['oligomenorrea', 'Oligomenorrea'], ['hipermenorrea', 'Hipermenorrea'],
        ['dismenorrea', 'Dismenorrea'], ['polimenorrea', 'Polimenorrea'], ['hipomenorrea', 'Hipomenorrea']
    ];

    // Field options: wide (whole row) · when (shown only if that question was answered "Sí") ·
    // unit/max/step (numbers) · placeholder. Section options: nav (short name), layout, fillNo.
    const SECTIONS = [
        { id: 'datos', nav: 'Datos', title: 'Datos personales y tutor', fields: [
            { type: 'patientData' },
            { key: 'fecha', label: 'Fecha de la anamnesis', type: 'date' },
            { key: 'ocupacion', label: 'Ocupación', type: 'text' },
            { key: 'tutor', label: 'Padre o tutor (menor de edad o con capacidades diferentes)', type: 'text' }
        ] },
        { id: 'motivo', nav: 'Motivo', title: 'Motivo de consulta', fields: [
            { key: 'motivo', label: 'Motivo de consulta', type: 'area', wide: true }
        ] },
        { id: 'familia', nav: 'Familia', title: 'Antecedentes familiares', layout: 'rows', fillNo: true, fields: [
            ...FAMILY.map(([key, label]) => ({ key: `familia.${key}`, label, type: 'family' })),
            { key: 'familia.otras', label: 'Otras', type: 'family', specify: true },
            { key: 'familia.observaciones', label: 'Observaciones', type: 'area', wide: true }
        ] },
        { id: 'personales', nav: 'Personales', title: 'Antecedentes personales patológicos', fields: [
            { key: 'padecimientosPrevios', label: 'Padecimientos presentados anteriormente', type: 'area', wide: true },
            { type: 'clinical', types: ['allergy', 'intolerance'], title: 'Alergias e intolerancias a alimentos y/o medicamentos' },
            { key: 'sueno', label: 'Horas de sueño al día', type: 'number', unit: 'h', max: 24, step: 0.5 }
        ] },
        { id: 'actual', nav: 'Actual', title: 'Padecimiento actual y terapéutica', fields: [
            { type: 'clinical', types: ['condition'], title: 'Padecimientos actuales (fecha de diagnóstico y terapéutica)' }
        ] },
        { id: 'medicamentos', nav: 'Medicamentos', title: 'Uso de medicamentos', layout: 'rows', fillNo: true, fields: [
            ...MEDICINES.map(([key, label]) => ({ key: `medicamentos.${key}`, label, type: 'yesno' })),
            { type: 'clinical', types: ['medication'], title: 'Detalle de medicación (cada medicamento con su dosis)' }
        ] },
        { id: 'sustancias', nav: 'Sustancias', title: 'Consumo de sustancias bioactivas', fillNo: true, fields: [
            { key: 'sustancias', label: 'Consumo de sustancias', type: 'substances', items: SUBSTANCES }
        ] },
        { id: 'gineco', nav: 'Gineco', title: 'Antecedentes gineco-obstétricos', femaleOnly: true, fields: [
            { key: 'gineco.menarca', label: 'Menarca', type: 'number', unit: 'años', max: 30 },
            { key: 'gineco.ritmo', label: 'Ritmo', type: 'text', placeholder: 'Ej.: 28 x 5' },
            { key: 'gineco.fum', label: 'FUM (fecha de última menstruación)', type: 'date' },
            { key: 'gineco.mpf', label: 'MPF (método de planificación familiar)', type: 'text' },
            { key: 'gineco.menstruacion', label: 'Menstruación', type: 'checks', items: MENSTRUATION, wide: true },
            { key: 'gineco.gestas', label: 'Gestas', type: 'number', max: 30 },
            { key: 'gineco.partos', label: 'Partos', type: 'number', max: 30 },
            { key: 'gineco.abortos', label: 'Abortos', type: 'number', max: 30 },
            { key: 'gineco.cesarea', label: 'Cesáreas', type: 'number', max: 30 },
            { key: 'gineco.embarazada', label: '¿Embarazada?', type: 'yesno' },
            { key: 'gineco.fechaProbableParto', label: 'Fecha probable de parto', type: 'date', when: 'gineco.embarazada' }
        ] },
        { id: 'actividad', nav: 'Actividad', title: 'Actividad física y deporte', fields: [
            { key: 'physicalActivity.level', store: 'patient', label: 'Nivel de actividad física', type: 'choice', items: ACTIVITY, wide: true },
            { key: 'physicalActivity.active', store: 'patient', label: '¿Realiza algún deporte?', type: 'yesno' },
            { key: 'physicalActivity.types', store: 'patient', label: '¿Cuál?', type: 'text', when: 'physicalActivity.active' },
            { key: 'physicalActivity.frequency', store: 'patient', label: 'Frecuencia', type: 'number', unit: 'días por semana', max: 7, when: 'physicalActivity.active' },
            { key: 'physicalActivity.duration', store: 'patient', label: 'Duración', type: 'number', unit: 'min por sesión', max: 600, when: 'physicalActivity.active' },
            { key: 'physicalActivity.caloriesBurned', store: 'patient', label: 'Calorías quemadas (estimado)', type: 'number', unit: 'kcal por semana', max: 50000, when: 'physicalActivity.active' }
        ] },
        { id: 'dieta', nav: 'Dieta', title: 'Valoración dietética', fields: [
            { type: 'sub', text: 'Dietas anteriores' },
            { key: 'dieta.especial', label: '¿Ha llevado una dieta especial?', type: 'yesno' },
            { key: 'dieta.veces', label: 'Cuántas veces', type: 'number', max: 99, when: 'dieta.especial' },
            { key: 'dieta.razon', label: 'Razón', type: 'text', when: 'dieta.especial' },
            { key: 'dieta.tipo', label: '¿Qué tipo de dieta?', type: 'text', when: 'dieta.especial' },
            { key: 'dieta.tiempo', label: '¿Por cuánto tiempo?', type: 'text', when: 'dieta.especial' },
            { key: 'dieta.hace', label: '¿Hace cuánto?', type: 'text', when: 'dieta.especial' },
            { key: 'dieta.constante', label: '¿Fue constante?', type: 'yesno', when: 'dieta.especial' },
            { key: 'dieta.resultados', label: '¿Obtuvo los resultados esperados?', type: 'yesno', when: 'dieta.especial' },
            { key: 'dieta.costo', label: '¿Qué fue lo que más le costó?', type: 'area', wide: true, when: 'dieta.especial' },
            { type: 'note', text: 'Medicamentos para bajar de peso: ver «Uso de medicamentos».' },
            { type: 'sub', text: 'Comidas del día' },
            { key: 'dieta.comidasDia', label: '¿Cuántas comidas realiza al día?', type: 'number', max: 15 },
            { key: 'dieta.comidasCuales', label: '¿Cuáles?', type: 'text' },
            { key: 'dieta.prepara', label: '¿Quién prepara sus alimentos?', type: 'text' },
            { key: 'dieta.entreComidas', label: '¿Come entre comidas?', type: 'yesno' },
            { key: 'dieta.entreComidasQue', label: '¿Qué come entre comidas?', type: 'text', when: 'dieta.entreComidas' },
            { key: 'dieta.modifico', label: '¿Ha modificado su alimentación en los últimos 6 meses?', type: 'yesno' },
            { key: 'dieta.modificoPor', label: '¿Por qué? (trabajo, estudio u otra actividad)', type: 'text', when: 'dieta.modifico' },
            { key: 'dieta.modificoComo', label: '¿Cómo la modificó?', type: 'text', when: 'dieta.modifico' },
            { key: 'dieta.apetito', label: 'Apetito', type: 'text' },
            { key: 'dieta.horaHambre', label: '¿A qué hora tiene más hambre?', type: 'text' },
            { type: 'sub', text: 'Hábitos de consumo' },
            { key: 'dieta.agua', label: '¿Consume agua natural regularmente?', type: 'yesno' },
            { key: 'dieta.litros', label: '¿Cuántos litros o vasos al día?', type: 'text', when: 'dieta.agua' },
            { key: 'dieta.frutas', label: 'Frutas', type: 'number', unit: 'por día', max: 30 },
            { key: 'dieta.verduras', label: 'Verduras', type: 'number', unit: 'por día', max: 30 },
            { key: 'dieta.frituras', label: '¿Prepara regularmente alimentos fritos o empanizados?', type: 'choice', items: FREQUENCY, wide: true },
            { key: 'dieta.dulces', label: '¿Consume regularmente dulces, chocolates, mieles, pan dulce o galletas?', type: 'choice', items: FREQUENCY, wide: true },
            { key: 'dieta.bebidasAzucar', label: '¿Consume regularmente bebidas con azúcar?', type: 'choice', items: FREQUENCY, wide: true },
            { key: 'dieta.suplemento', label: '¿Toma algún suplemento o complemento alimenticio?', type: 'yesno' },
            { key: 'dieta.suplementoCual', label: '¿Cuál suplemento?', type: 'text', when: 'dieta.suplemento' },
            { key: 'dieta.suplementoPor', label: '¿Por qué lo toma?', type: 'text', when: 'dieta.suplemento' },
            { type: 'sub', text: 'Preferencias y emociones' },
            { key: 'dieta.preferidos', label: 'Alimentos preferidos', type: 'area' },
            { key: 'dieta.noAgradan', label: 'Alimentos que no le agradan o no acostumbra', type: 'area' },
            { key: 'dieta.emocional', label: '¿Su consumo de alimentos varía cuando está triste, nervioso o ansioso?', type: 'yesno' },
            { key: 'dieta.emocionalComo', label: '¿Cómo varía?', type: 'text', when: 'dieta.emocional' }
        ] },
        { id: 'final', nav: 'Responsable', title: 'Responsable', fields: [
            { key: 'realizadaPor', label: 'Realizada por', type: 'text' }
        ] }
    ];

    const FIELDS = SECTIONS.flatMap(s => s.fields).filter(f => f.key);
    const SUBLABELS = {
        presencia: 'presencia', parentesco: 'parentesco', especificar: 'especificar', tipo: 'tipo',
        frecuencia: 'frecuencia', cantidad: 'cantidad'
    };
    const itemName = (field, part) => {
        const item = (field.items || []).find(i => (i.v ?? i[0]) === part);
        return item ? (item.l ?? item[1]) : null;
    };

    // Human label of a stored path: "familia.diabetes.presencia" -> "Diabetes · presencia",
    // "sustancias.alcohol.tipo" -> "Consumo de sustancias · Alcohol · tipo"
    function labelOf(path) {
        const field = FIELDS.filter(f => path === f.key || path.startsWith(`${f.key}.`))
            .sort((a, b) => b.key.length - a.key.length)[0];
        if (!field) return path;
        const parts = path.slice(field.key.length).split('.').filter(Boolean);
        const names = parts.map(p => itemName(field, p) || SUBLABELS[p] || p);
        return [field.label, ...names].join(' · ');
    }

    // Values of the record for a field key ("familia.diabetes" -> record.familia.diabetes)
    const valueAt = (object, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), object);

    // Writes value at path, creating the objects on the way
    function setAt(object, path, value) {
        const keys = path.split('.');
        const last = keys.pop();
        const target = keys.reduce((o, k) => (o[k] = o[k] || {}), object);
        target[last] = value;
        return object;
    }

    // Value of a field: the patient's own record for physical activity, the anamnesis for the rest
    function valueOf(field, record) {
        if (!field.key) return undefined;
        if (field.store === 'patient') return valueAt(record.physicalActivity, field.key.replace('physicalActivity.', ''));
        return valueAt(record.data, field.key);
    }

    // A follow-up question counts only when its parent question was answered "Sí"
    function shown(field, record) {
        if (!field.when) return true;
        const parent = FIELDS.find(f => f.key === field.when);
        const answer = parent ? valueOf(parent, record) : undefined;
        return answer === true || answer === 'si';
    }

    return { SECTIONS, FIELDS, labelOf, valueAt, valueOf, shown, setAt, itemName, FREQUENCY, ACTIVITY, SUBSTANCES, MENSTRUATION, MEDICINES, FAMILY };
})();
