/**
 * state/patients.js - Patients, measurements and conditions (saved in the server).
 * "Desactivar" deactivates in the server; the record stays and can be reactivated.
 */

Object.assign(State, (function() {
    const S = State;
    const enc = encodeURIComponent;

    // --- Patients
    const getPatients = () => [...S._data.patients];
    // Meta de kcal que decide el servidor (manual > evaluación > plan > fórmula), por paciente. La publica planner-targets.
    const energyTargets = new Map();
    const setEnergyTarget = (patientId, kcal) => {
        if (!patientId) return;
        if (kcal == null) energyTargets.delete(patientId); else energyTargets.set(patientId, Math.round(kcal));
        S.emit('energyTarget:updated', patientId);
    };
    const getPatient = (id) => S._find('patients', id);
    const findPatientByEmail = (email) => (email ? S._data.patients.find(p => p.email?.toLowerCase() === email.trim().toLowerCase()) || null : null);

    const searchPatients = (query) => {
        if (!query || typeof query !== 'string' || !query.trim()) return getPatients();
        const q = query.toLowerCase();
        return S._data.patients.filter(p =>
            p.firstName?.toLowerCase().includes(q) || p.lastName?.toLowerCase().includes(q) ||
            p.email?.toLowerCase().includes(q) || p.phone?.includes(q));
    };

    const patientsChanged = () => S.emit('patients:updated', S._data.patients);

    async function addPatient(data) {
        const patient = S._put('patients', await S._api('POST', '/api/patients', data));
        patientsChanged();
        S.emit('patients:added', patient);
        return patient;
    }

    async function updatePatient(id, data) {
        const patient = S._put('patients', await S._api('PUT', `/api/patients/${enc(id)}`, data));
        patientsChanged();
        S.emit('patients:changed', patient);
        return patient;
    }

    // Fresh copy from the server (e.g. after linking it to billing)
    async function refreshPatient(id) {
        const { metrics, conditions, allergies, ...patient } = await S._api('GET', `/api/patients/${enc(id)}`); // eslint-disable-line no-unused-vars
        S._put('patients', patient);
        patientsChanged();
        return patient;
    }

    async function deletePatient(id) {
        await S._api('DELETE', `/api/patients/${enc(id)}`);
        S._drop('patients', id);
        for (const list of ['patientMetrics', 'patientConditions', 'patientPlans', 'patientProgress']) {
            S._replaceAll(list, S._data[list].filter(x => x.patientId !== id));
        }
        patientsChanged();
        S.emit('patients:deleted', { id });
        return true;
    }

    // --- Measurements
    const getPatientMetrics = (patientId) => S._data.patientMetrics.filter(m => m.patientId === patientId)
        .sort((a, b) => new Date(b.date) - new Date(a.date));
    // Measurements that may be missing from the newest row (a portal row has only weight and waist)
    const CARRIED_FIELDS = ['weight', 'height', 'activityLevel', 'bodyFat', 'muscleMass', 'waist', 'chest', 'hips',
        'ciaAbdominal', 'ciaBrazo', 'ciaPierna', 'cadera'];

    // Mirror of lib/calc-weight.js on the backend: the newest consultorio weight. The portal's weight does not feed the numbers.
    const calcWeightOf = (rows) => rows.find(m => m.weight != null && m.source !== 'portal')?.weight ?? null;

    // The newest row, each field taken from the latest row that has it; BMI from the calculation weight and the height
    const getLatestMetrics = (patientId) => {
        const rows = getPatientMetrics(patientId);
        if (!rows.length) return null;
        const latest = { ...rows[0] };
        for (const field of CARRIED_FIELDS) {
            if (latest[field] == null) latest[field] = rows.find(r => r[field] != null)?.[field] ?? null;
        }
        const bmi = S.calculateBMI(calcWeightOf(rows), latest.height);
        return { ...latest, bmi: bmi ?? null, bmiCategory: bmi ? S.getBMICategory(bmi) : null };
    };
    const metricsChanged = (patientId) => S.emit('patientMetrics:updated', { patientId, metrics: getPatientMetrics(patientId) });

    // Un registro clínico guardado: la lista de pacientes deja de mostrar «Sin registro» sin recargar (solo etiqueta)
    function noteRecordDate(patientId, dateIso) {
        const patient = S._find('patients', patientId);
        if (!patient) return;
        const updated = PatientRecency.withRecordDate(patient, dateIso);
        if (updated === patient) return;
        S._put('patients', updated);
        S.emit('patients:updated', getPatients());
    }

    async function addPatientMetric(patientId, data) {
        const weight = parseFloat(data.weight) || null;
        const height = parseFloat(data.height) || null;
        const bmi = S.calculateBMI(weight, height);
        const body = { ...data, weight, height, bmi, bmiCategory: bmi ? S.getBMICategory(bmi) : null };
        const metric = S._put('patientMetrics', await S._api('POST', `/api/patients/${enc(patientId)}/metrics`, body));
        noteRecordDate(patientId, metric?.date || data.date || S._today());
        metricsChanged(patientId);
        return metric;
    }

    async function deletePatientMetric(id) {
        const metric = S._find('patientMetrics', id);
        if (!metric) return false;
        await S._api('DELETE', `/api/patients/${enc(metric.patientId)}/metrics/${enc(id)}`);
        S._drop('patientMetrics', id);
        metricsChanged(metric.patientId);
        return true;
    }

    // --- Conditions
    const getPatientConditions = (patientId) => S._data.patientConditions.filter(c => c.patientId === patientId)
        .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
    const getAllergies = (patientId) => getPatientConditions(patientId).filter(c => c.type === 'allergy' || c.type === 'intolerance');
    const conditionsChanged = (patientId) => S.emit('patientConditions:updated', { patientId, conditions: getPatientConditions(patientId) });

    async function addPatientCondition(patientId, data) {
        const condition = S._put('patientConditions', await S._api('POST', `/api/patients/${enc(patientId)}/conditions`, data));
        conditionsChanged(patientId);
        return condition;
    }

    async function updatePatientCondition(id, data) {
        const current = S._find('patientConditions', id);
        if (!current) return null;
        const condition = S._put('patientConditions', await S._api('PUT', `/api/patients/${enc(current.patientId)}/conditions/${enc(id)}`, data));
        conditionsChanged(current.patientId);
        return condition;
    }

    async function deletePatientCondition(id) {
        const condition = S._find('patientConditions', id);
        if (!condition) return false;
        await S._api('DELETE', `/api/patients/${enc(condition.patientId)}/conditions/${enc(id)}`);
        S._drop('patientConditions', id);
        conditionsChanged(condition.patientId);
        return true;
    }

    const getSuggestedActivities = () => [...S.DEFAULT_SUGGESTED_ACTIVITIES];

    const getSuggestedActivitiesByCategory = (category) => {
        if (!category || category === 'all') return S.DEFAULT_SUGGESTED_ACTIVITIES;
        return S.DEFAULT_SUGGESTED_ACTIVITIES.filter(a => a.category === category);
    };

    const getSuggestedActivitiesByIntensity = (intensity) => {
        if (!intensity || intensity === 'all') return S.DEFAULT_SUGGESTED_ACTIVITIES;
        return S.DEFAULT_SUGGESTED_ACTIVITIES.filter(a => a.intensity === intensity);
    };

    /**
     * Get patient context for planner
     */
    const getPatientContext = (patientId) => {
        if (!patientId) return null;
        
        const patient = getPatient(patientId);
        if (!patient) return null;

        const activePlan = S.getActivePlan(patientId);
        const conditions = getPatientConditions(patientId);
        const latestMetrics = getLatestMetrics(patientId);
        
        // Get allergies and intolerances
        const allergies = conditions
            .filter(c => c.type === 'allergy' || c.type === 'intolerance')
            .map(c => c.name.toLowerCase());
        
        // Get dietary notes from conditions
        const dietaryNotes = conditions
            .filter(c => c.dietaryNotes)
            .map(c => c.dietaryNotes);

        return {
            patient,
            activePlan,
            conditions,
            allergies,
            dietaryNotes,
            latestMetrics,
            // La misma cifra que el panel de nutrientes y las tarjetas; sin dato del servidor, la del plan
            targetCalories: energyTargets.get(patientId) ?? (activePlan?.dailyTarget || 2000),
            planTarget: activePlan?.dailyTarget || 2000,   // lo que se guarda como daily_target del plan
            goal: activePlan?.dietGoal || 'maintenance'
        };
    };

    /**
     * Check if recipe contains allergens
     */
    const checkRecipeAllergens = (recipeId, patientId) => {
        if (!patientId) return { hasAllergens: false, allergens: [] };
        
        const recipe = S.getRecipe(recipeId);
        if (!recipe) return { hasAllergens: false, allergens: [] };

        const context = getPatientContext(patientId);
        if (!context || context.allergies.length === 0) {
            return { hasAllergens: false, allergens: [] };
        }

        // Check recipe ingredients and name for allergens
        const recipeText = `${recipe.name} ${recipe.notes || ''}`.toLowerCase();
        const matchedAllergens = context.allergies.filter(allergy => 
            recipeText.includes(allergy) ||
            recipe.ingredients?.some(ing => {
                const ingredient = S.getIngredient(ing.ingredientId);
                return ingredient && ingredient.name.toLowerCase().includes(allergy);
            })
        );

        return {
            hasAllergens: matchedAllergens.length > 0,
            allergens: matchedAllergens
        };
    };

    return {
        getPatients, getPatient, findPatientByEmail, searchPatients, addPatient, updatePatient, refreshPatient, deletePatient,
        getPatientMetrics, getLatestMetrics, calcWeightOf, addPatientMetric, deletePatientMetric, noteRecordDate,
        getPatientConditions, getAllergies, addPatientCondition, updatePatientCondition, deletePatientCondition,
        getSuggestedActivities, getSuggestedActivitiesByCategory, getSuggestedActivitiesByIntensity,
        getPatientContext, setEnergyTarget, checkRecipeAllergens
    };
})());
