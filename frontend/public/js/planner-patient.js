/**
 * planner-patient.js - Patient of the planner: selector, loading and saving the
 * patient's week on the server. The patient sheet is in planner-sidebar.js.
 */

const PlannerPatient = (function() {
    let patientSelect, dailyTarget, dietGoal;
    let selectedId = null;

    function init() {
        patientSelect = document.getElementById('planner-patient-select');
        dailyTarget = document.getElementById('daily-target');
        dietGoal = document.getElementById('planner-diet-goal');

        patientSelect?.addEventListener('change', handlePatientChange);
        document.getElementById('btn-save-patient-plan')?.addEventListener('click', saveToPatient);
        document.getElementById('btn-print-week')?.addEventListener('click', () => PrintPlan.fromPlanner());
        State.subscribe('patients:updated', populatePatientSelector);
        State.subscribe('energyTarget:updated', (id) => { if (id === selectedId) updatePatientInfo(); });
        populatePatientSelector();
    }

    /**
     * Populate patient dropdown
     */
    function populatePatientSelector() {
        if (!patientSelect) return;
        
        const patients = State.getPatients();
        const currentValue = patientSelect.value;

        patientSelect.innerHTML = '<option value="">Sin paciente</option>' +
            patients.map(p => `<option value="${UI.escapeHtml(p.id)}">${UI.escapeHtml(p.firstName)} ${UI.escapeHtml(p.lastName)}</option>`).join('');

        // Restore selection (the patient's week is not reloaded: unsaved changes stay)
        if (currentValue && patients.find(p => p.id === currentValue)) {
            patientSelect.value = currentValue;
            updatePatientInfo();
        }
    }

    /**
     * Patient chosen: show their saved week. No patient: back to the template's week.
     */
    function handlePatientChange() {
        selectedId = patientSelect?.value || null;
        State.forgetLoadedWeek(); // the week on screen is no longer known to be the selected patient's (R94-09)
        State.emit('plannerPatient:changed', selectedId);
        if (selectedId) {
            updatePatientInfo();
            loadPatientWeek(selectedId);
        } else {
            State.setCurrentTemplate(State.getCurrentTemplateId());
        }
    }

    // One of the patient's four weeks (3c). Week 1 when no week is named
    async function loadPatientWeek(patientId, weekNumber = 1) {
        try {
            const week = await State.loadPatientWeek(patientId, weekNumber);
            if (patientId !== selectedId) return; // another patient was chosen meanwhile
            const loaded = State.getLoadedItems(patientId);
            State.setWeekPlan(week, patientId, State.getLoadedActivity(patientId), loaded);
            if (loaded?.found) UI.toastInfo(`Semana ${weekNumber} de ${State.getPatient(patientId)?.firstName} cargada`);
        } catch (e) {
            UI.toastError('No se pudo cargar la semana del paciente: ' + e.message);
        }
    }

    // Another week of the same patient. Unsaved changes of this week are lost, so it asks first
    function showWeek(weekNumber) {
        if (!selectedId || weekNumber === State.getWeekNumber()) return;
        const go = () => loadPatientWeek(selectedId, weekNumber);
        if (State.hasUnsavedWeek()) UI.confirm('Hay cambios sin guardar en esta semana. Si cambiás de semana se pierden. ¿Seguir?', go);
        else go();
    }

    /**
     * The patient's daily target and goal go to the planner header
     */
    function updatePatientInfo() {
        const context = selectedId ? State.getPatientContext(selectedId) : null;
        if (!context) return;
        if (dailyTarget) dailyTarget.value = context.targetCalories;
        if (dietGoal) dietGoal.value = context.goal;
        // The day cards compare against the profile, not the input. planDailyTarget is the plan's own value: it is what gets saved
        State.updateDietProfile({ dailyTarget: context.targetCalories, planDailyTarget: context.planTarget, goal: context.goal });
    }

    /**
     * Save current week plan to patient
     */
    // Returns true when the week was saved
    async function saveToPatient() {
        if (!selectedId) {
            UI.toastError('Primero elegí un paciente');
            return false;
        }

        const weekPlan = State.getWeekPlan();
        const hasMeals = State.hasMeals(); // the week's lists count too: a loose food is a meal (R98-03)

        // The activity can be saved alone (A11-01): it goes to the planner, not to a new meal plan
        const hasActivity = Object.values(State.getActivityPlan()).some(items => items.length > 0);

        if (!hasMeals && !hasActivity) {
            UI.toastWarning('No hay comidas para guardar');
            return false;
        }

        try {
            const target = State.getDietProfile().planDailyTarget || 2000;   // no la meta del servidor: no pisa el plan
            await State.savePlannerToPatient(selectedId, weekPlan, target);
            const name = State.getPatient(selectedId)?.firstName;
            UI.toastSuccess(hasMeals ? `Plan guardado para ${name}` : `Actividad guardada para ${name}`);
            return true;
        } catch (error) {
            UI.toastError(error.message);
            return false;
        }
    }

    return { init, getSelectedId: () => selectedId, showWeek, loadWeek: loadPatientWeek, saveToPatient };
})();
