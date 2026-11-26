/**
 * planner-weeks.js - The patient's weeks on the planner (3c): a tab per week of her cycle, and the dialog for the cycle
 * (how many weeks, the day it starts) and for copying this week into another. Only with a patient chosen.
 */

const PlannerWeeks = (function() {
    const bar = () => document.getElementById('planner-week-bar');
    const WEEK_NUMBERS = [1, 2, 3, 4];
    let patientId = null;
    let cycle = null;

    function init() {
        bar()?.addEventListener('click', onClick);
        State.subscribe('plannerPatient:changed', onPatientChanged);
        State.subscribe('weekPlan:updated', render);
    }

    async function onPatientChanged(id) {
        patientId = id || null;
        cycle = null;
        if (patientId) {
            try { cycle = await State.loadCycle(patientId); } catch (e) { UI.toastError('No se pudo cargar el ciclo: ' + e.message); }
        }
        render();
    }

    function render() {
        const el = bar();
        if (!el) return;
        if (!patientId || !cycle) { el.hidden = true; el.innerHTML = ''; return; }
        el.hidden = false;
        const current = State.getWeekNumber();
        // Compact, inside the planner bar: "Semana [1][2][3][4]" and the cycle button (its start date in the tooltip)
        const tabs = WEEK_NUMBERS.slice(0, cycle.weeks).map(n => `
            <button type="button" class="planner-week-bar__tab${n === current ? ' active' : ''}" data-week="${n}" aria-pressed="${n === current}" title="Semana ${n}">${n}</button>`).join('');
        const start = cycle.startDate ? `Empieza el ${UI.formatDate(cycle.startDate)}` : 'Sin fecha de inicio: se ve la semana 1';
        el.innerHTML = `
            <span class="planner-week-bar__label">Semana</span>
            <div class="planner-week-bar__tabs" role="group" aria-label="Semanas del plan">${tabs}</div>
            <button type="button" class="btn btn--secondary btn--sm" data-cycle="1" title="Ciclo y copia de semanas · ${UI.escapeHtml(start)}">Ciclo</button>`;
    }

    function onClick(e) {
        const tab = e.target.closest('[data-week]');
        if (tab) { PlannerPatient.showWeek(Number(tab.dataset.week)); return; }
        if (e.target.closest('[data-cycle]')) openDialog();
    }

    // The cycle: how many weeks and the day it starts. Changing the number of weeks starts the cycle again, after asking
    function openDialog() {
        const current = State.getWeekNumber();
        const others = WEEK_NUMBERS.slice(0, cycle.weeks).filter(n => n !== current);
        const content = document.createElement('div');
        content.innerHTML = `
            <h4>Ciclo del plan</h4>
            <div class="form-row">
                <div class="form-group">
                    <label class="form-label" for="cycle-weeks">Cantidad de semanas</label>
                    <select id="cycle-weeks" class="form-select">
                        ${WEEK_NUMBERS.map(n => `<option value="${n}" ${n === cycle.weeks ? 'selected' : ''}>${n} ${n === 1 ? 'semana' : 'semanas'}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label" for="${DateField.textId('cycle-start')}">Empieza el</label>
                    ${DateField.html({ id: 'cycle-start', value: cycle.startDate || '', label: 'La fecha de inicio del ciclo', ariaLabel: 'Empieza el' })}
                </div>
            </div>
            <p class="form-hint">Cada 7 días pasa a la semana siguiente; después de la última vuelve a la 1. Sin fecha, se ve la semana 1.</p>
            <button type="button" class="btn btn--secondary btn--sm" id="cycle-today">Empezar hoy</button>
            <hr>
            <h4>Copiar la semana ${current}</h4>
            <p class="form-hint">Copia las comidas y la actividad. Lo que tenga la semana elegida queda guardado como versión y se reemplaza.</p>
            ${others.length ? `<div class="form-row">
                <div class="form-group">
                    <label class="form-label" for="copy-to">Copiar a</label>
                    <select id="copy-to" class="form-select">${others.map(n => `<option value="${n}">Semana ${n}</option>`).join('')}</select>
                </div>
                <button type="button" class="btn btn--secondary" id="copy-week">Copiar semana</button>
            </div>` : '<p class="form-hint">Con una sola semana no hay a dónde copiar: subí la cantidad de semanas arriba.</p>'}`;
        let restart = false;
        content.querySelector('#cycle-today').addEventListener('click', () => {
            restart = true;
            DateField.set(content.querySelector('#cycle-start'), State._today());
        });
        content.querySelector('#copy-week')?.addEventListener('click', () => copyNow(current, Number(content.querySelector('#copy-to').value)));
        UI.openModal({
            title: 'Ciclo y copia de semanas',
            content,
            confirmText: 'Guardar ciclo',
            size: 'medium',
            onConfirm: () => {
                if (!DateField.validate(content)) return false;
                const weeks = Number(content.querySelector('#cycle-weeks').value);
                const startDate = content.querySelector('#cycle-start').value || null;
                if (weeks !== cycle.weeks) {
                    UI.confirm(`Cambiar la cantidad de semanas reinicia el ciclo desde hoy. ¿Seguir?`,
                        () => saveCycle({ weeks, restart: true }), () => openDialog());
                    return false;
                }
                saveCycle(restart ? { weeks, restart: true } : { weeks, startDate });
                return false; // saveCycle closes the dialog when the server has answered
            }
        });
    }

    async function saveCycle(changes) {
        try {
            cycle = await State.saveCycle(patientId, changes);
            UI.closeModal();
            render();
            UI.toastSuccess('Ciclo guardado');
        } catch (e) {
            UI.toastError(e.message);
        }
    }

    // The week on screen is saved first (copying takes what the server has), then it goes into the other week
    function copyNow(from, to) {
        if (!to) return;
        UI.confirm(`La semana ${to} se reemplaza por la copia de la semana ${from}. Lo que tenía queda guardado como versión. ¿Seguir?`, async () => {
            try {
                await PlannerPatient.saveToPatient();
                await State.copyPatientWeek(patientId, from, to);
                UI.toastSuccess(`Semana ${from} copiada a la semana ${to}`);
            } catch (e) {
                UI.toastError(e.message);
            }
        });
    }

    return { init, render };
})();

document.addEventListener('DOMContentLoaded', () => PlannerWeeks.init());
