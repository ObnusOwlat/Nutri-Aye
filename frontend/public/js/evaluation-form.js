/**
 * evaluation-form.js - Pestaña "Evaluación": el formulario. Precarga desde la ficha (editable), arma la entrada que
 * espera el servidor (sin coerción: un campo vacío se omite, nunca 0) y dice qué elecciones explícitas faltan.
 * Funciones puras salvo html(); las prueba test/evaluation-pantalla.test.js en un contexto aislado.
 */
const EvaluationForm = (function() {
    // Las opciones de actividad del contrato existente (energy.ACTIVITY_FACTORS); no son una tabla oficial de PAL
    const ACTIVITIES = [
        { key: 'sedentary', value: 1.2, label: 'Sedentaria' },
        { key: 'light', value: 1.375, label: 'Ligera' },
        { key: 'moderate', value: 1.55, label: 'Moderada' },
        { key: 'active', value: 1.725, label: 'Activa' },
        { key: 'very_active', value: 1.9, label: 'Muy activa' }
    ];
    const REFERENCE_BMIS = [21, 21.5, 22, 23];
    const FAT_METHODS = [['bioimpedance', 'Bioimpedancia'], ['skinfolds', 'Pliegues'], ['other', 'Otro']];
    const SEXES = [['male', 'Masculino'], ['female', 'Femenino'], ['other', 'Otro / sin dato']];

    const esc = (v) => (typeof UI !== 'undefined' ? UI.escapeHtml(v) : String(v ?? ''));
    const num = (v) => (v == null || v === '' ? '' : String(v).replace('.', ','));

    // "80,5" y "80.5" valen igual; vacío o ilegible = null (el servidor lo toma como "falta dato")
    function parseNumber(text) {
        const clean = String(text ?? '').trim().replace(',', '.');
        if (clean === '') return null;
        const n = Number(clean);
        return Number.isFinite(n) ? n : NaN;
    }

    // Valores iniciales: lo que la ficha ya tiene. Última medición del consultorio (no la que anotó el paciente desde el portal)
    function prefill(patient, metrics, today) {
        const own = (metrics || []).filter(m => m.source !== 'portal');
        const pick = (field) => own.find(m => m[field] != null)?.[field] ?? null;
        const fatRow = own.find(m => m.bodyFat != null);
        const level = ACTIVITIES.find(a => a.key === pick('activityLevel'));
        return {
            evaluationDate: today,
            weightKg: pick('weight'), heightCm: pick('height'),
            dateOfBirth: patient?.dateOfBirth ? String(patient.dateOfBirth).slice(0, 10) : '', ageYears: null,
            sex: ['male', 'female'].includes(patient?.gender) ? patient.gender : 'other',
            bodyFatPercent: fatRow?.bodyFat ?? null, bodyFatMethod: '', bodyFatMeasuredOn: fatRow ? String(fatRow.date).slice(0, 10) : '',
            bodyFatDetail: '', waistCm: pick('waist'), hipCm: pick('hips'),
            activityKey: level ? level.key : '', goalKind: 'maintain', goalMode: 'percent', goalValue: null,
            referenceBmi: '', adjust25: false
        };
    }

    // Lo que dice el formulario → { input, missing, invalid }. missing: elecciones obligatorias sin hacer;
    // invalid: números que no se pueden leer. Con cualquiera de las dos no se llama al servidor.
    function toInput(v) {
        const missing = [], invalid = [];
        const read = (label, text) => {
            const n = parseNumber(text);
            if (Number.isNaN(n)) invalid.push(label);
            return n;
        };
        const input = { evaluationDate: v.evaluationDate };
        // Mientras la fecha se escribe (o está a medias) se muestra como faltante, no como error del servidor
        if (!v.evaluationDate) missing.push('fecha de la evaluación');
        const put = (key, n) => { if (n !== null && !Number.isNaN(n)) input[key] = n; };
        put('weightKg', read('Peso', v.weightKg));
        put('heightCm', read('Talla', v.heightCm));
        if (v.dateOfBirth) input.dateOfBirth = v.dateOfBirth;
        else put('ageYears', read('Edad', v.ageYears));
        if (v.sex) input.sex = v.sex;

        const fat = read('% de grasa', v.bodyFatPercent);
        if (fat !== null && !Number.isNaN(fat)) {
            if (!v.bodyFatMethod) missing.push('método de la grasa');
            if (!v.bodyFatMeasuredOn) missing.push('fecha de la grasa');
            if (v.bodyFatMethod === 'other' && !String(v.bodyFatDetail || '').trim()) missing.push('detalle del método de la grasa');
            input.bodyFat = { percent: fat, method: v.bodyFatMethod, measuredOn: v.bodyFatMeasuredOn };
            if (String(v.bodyFatDetail || '').trim()) input.bodyFat.methodDetail = String(v.bodyFatDetail).trim();
        }
        put('waistCm', read('Cintura', v.waistCm));
        put('hipCm', read('Cadera', v.hipCm));

        const level = ACTIVITIES.find(a => a.key === v.activityKey);
        if (level) input.activityFactor = level.value; else missing.push('actividad');

        if (v.goalKind === 'maintain') input.goal = { kind: 'maintain' };
        else {
            const value = read('Valor del objetivo', v.goalValue);
            if (value === null) missing.push('valor del objetivo');
            else input.goal = { kind: v.goalKind, mode: v.goalMode, value };
        }
        const bmi = parseNumber(v.referenceBmi);
        if (bmi === null || Number.isNaN(bmi)) missing.push('IMC de referencia');
        else input.reference = { bmi, adjust25: !!v.adjust25 };
        return { input, missing, invalid };
    }

    const options = (list, selected, blank) => (blank ? `<option value="">${esc(blank)}</option>` : '') +
        list.map(([value, label]) => `<option value="${esc(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${esc(label)}</option>`).join('');

    const field = (id, label, control, hint = '') => `<div class="evaluation-field">
        <label class="form-label" for="ev-${id}">${esc(label)}</label>${control}${hint ? `<small class="text-muted">${hint}</small>` : ''}</div>`;
    const text = (id, label, value, hint, unit) => field(id, unit ? `${label} (${unit})` : label,
        `<input id="ev-${id}" name="${id}" class="form-input" inputmode="decimal" autocomplete="off" value="${esc(num(value))}">`, hint);
    const date = (id, label, value, kind = 'date') => `<div class="evaluation-field">
        <label class="form-label" for="${DateField.textId(`ev-${id}`)}">${esc(label)}</label>${DateField.html({ id: `ev-${id}`, name: id, value, kind, label, ariaLabel: label })}</div>`;
    const select = (id, label, list, selected, blank, hint) => field(id, label,
        `<select id="ev-${id}" name="${id}" class="form-select">${options(list, selected, blank)}</select>`, hint);

    function html(v) {
        const activities = ACTIVITIES.map(a => [a.key, `${a.label} (${String(a.value).replace('.', ',')})`]);
        const bmis = REFERENCE_BMIS.map(b => [b, `IMC ${String(b).replace('.', ',')}`]);
        const goals = [['maintain', 'Mantener'], ['lose', 'Bajar'], ['gain', 'Subir']];
        const modes = [['percent', '% del total a bajar o subir'], ['kcal', 'kcal por día a bajar o subir']];
        return `<fieldset class="evaluation-group"><legend>Datos</legend>
                ${date('evaluationDate', 'Fecha de la evaluación', v.evaluationDate)}
                ${text('weightKg', 'Peso', v.weightKg, '', 'kg')}
                ${text('heightCm', 'Talla', v.heightCm, 'En centímetros, por ejemplo 168', 'cm')}
                ${date('dateOfBirth', 'Fecha de nacimiento', v.dateOfBirth, 'birth')}
                ${text('ageYears', 'Edad si no hay nacimiento', v.ageYears, 'Se usa solo sin fecha de nacimiento', 'años')}
                ${select('sex', 'Sexo para las ecuaciones', SEXES, v.sex, '', 'Sin dato, las ecuaciones por sexo quedan en «falta dato»')}
            </fieldset>
            <fieldset class="evaluation-group"><legend>Composición y medidas</legend>
                ${text('bodyFatPercent', 'Grasa corporal', v.bodyFatPercent, '', '%')}
                ${select('bodyFatMethod', 'Método de la grasa', FAT_METHODS, v.bodyFatMethod, 'Elegir…')}
                ${date('bodyFatMeasuredOn', 'Fecha de la medición de grasa', v.bodyFatMeasuredOn)}
                ${field('bodyFatDetail', 'Detalle si el método es «Otro»', `<input id="ev-bodyFatDetail" name="bodyFatDetail" class="form-input" maxlength="200" value="${esc(v.bodyFatDetail)}">`)}
                ${text('waistCm', 'Cintura', v.waistCm, '', 'cm')}
                ${text('hipCm', 'Cadera', v.hipCm, '', 'cm')}
            </fieldset>
            <fieldset class="evaluation-group"><legend>Actividad, objetivo y referencia</legend>
                ${select('activityKey', 'Actividad', activities, v.activityKey, 'Elegir…')}
                ${select('goalKind', 'Objetivo', goals, v.goalKind)}
                ${select('goalMode', 'El objetivo se expresa en', modes, v.goalMode)}
                ${text('goalValue', 'Cantidad del objetivo', v.goalValue, 'Es lo que se RESTA (Bajar) o SUMA (Subir) al total, no la meta. Para llegar a 1900 kcal desde 2200, cargá 300. Positiva.')}
                ${select('referenceBmi', 'Peso de referencia', bmis, v.referenceBmi, 'Elegir…', 'Convención elegida, no un peso ideal')}
                ${field('adjust25', 'Ajuste del 25 %', `<label class="evaluation-check"><input id="ev-adjust25" name="adjust25" type="checkbox" ${v.adjust25 ? 'checked' : ''}> Calcular peso ajustado</label>`)}
            </fieldset>`;
    }

    // Lee los valores del formulario del DOM
    function read(form) {
        const get = (name) => form.elements[name];
        const out = {};
        for (const name of ['evaluationDate', 'weightKg', 'heightCm', 'dateOfBirth', 'ageYears', 'sex', 'bodyFatPercent', 'bodyFatMethod',
            'bodyFatMeasuredOn', 'bodyFatDetail', 'waistCm', 'hipCm', 'activityKey', 'goalKind', 'goalMode', 'goalValue', 'referenceBmi']) out[name] = get(name).value;
        out.adjust25 = get('adjust25').checked;
        return out;
    }

    return { ACTIVITIES, parseNumber, prefill, toInput, html, read };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EvaluationForm;
