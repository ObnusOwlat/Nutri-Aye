// The audit list (Actividad and the patient's history) must show every kind of entry, and one odd entry must
// never take the whole list down. The real file runs in a sandbox with a minimal UI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function auditView() {
    const UI = {
        escapeHtml: (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
        label: (group, value) => value
    };
    const context = vm.createContext({ UI });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/public/js/dose-format.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/public/js/audit-view.js'), 'utf8'), context);
    return vm.runInContext('AuditView', context);
}

const entry = (over) => ({ id: 'e', action: 'update', entity: 'patient', entityId: 'p1', patientName: 'Ana Pérez', userName: 'Ariel', changes: null, createdAt: '2026-10-28T12:00:00Z', ...over });

test('una decisión de progresión se lee como una línea: ejercicio, de y a, y cómo quedó', () => {
    const html = auditView().listHtml([entry({
        action: 'applied', entity: 'progression', userName: 'Ariel',
        changes: { refId: '111', itemName: 'Sentadilla', from: { sets: 3, reps: 10, weightKg: 20 }, to: { sets: 3, reps: 12, weightKg: 20 }, status: 'applied' }
    })]);
    assert.match(html, /Sentadilla: 3 × 10 · 20 kg → 3 × 12 · 20 kg · aplicada/);
    const dismissed = auditView().listHtml([entry({ action: 'dismissed', entity: 'progression', changes: { refId: '111', itemName: 'Sentadilla', from: { reps: 10 }, to: null, status: 'dismissed' } })]);
    assert.match(dismissed, /Sentadilla: 10 reps · descartada/);
});

test('las marcas del paciente se leen con su texto, sin desarmar strings ni romper con null', () => {
    const av = auditView();
    // As the backend writes them: no staff user, and the actor in the changes
    const meal = av.listHtml([entry({ action: 'meal_mark', entity: 'meal_check', userName: null, changes: { actor: 'paciente', accessId: 'a1', date: '2026-10-28', mealType: 'lunch', status: 'other', note: 'Milanesa' } })]);
    assert.match(meal, /2026-10-28 · lunch · otra cosa · "Milanesa"/);
    assert.match(meal, /Paciente \(portal\)/);
    const exercise = av.listHtml([entry({ action: 'exercise_mark', entity: 'exercise_check', changes: { done: true, effort: 'hard' } })]);
    assert.match(exercise, /tildado · me costó/);
    const water = av.listHtml([entry({ action: 'water_mark', entity: 'water_log', changes: { date: '2026-10-28', appliedMl: 250, totalMl: 500 } })]);
    assert.match(water, /agregó 250 ml \(total 500 ml\)/);
    const undo = av.listHtml([entry({ action: 'water_undo', entity: 'water_log', changes: { date: '2026-10-28', undoneMl: 250, totalMl: 250 } })]);
    assert.match(undo, /deshizo 250 ml/);
});

test('una fila rara no tira la lista: texto, null, arreglo suelto y campo sin par se muestran o se avisan', () => {
    const av = auditView();
    const rows = [
        entry({ id: 'a', changes: 'hola' }),
        entry({ id: 'b', changes: null }),
        entry({ id: 'c', entity: 'patient', changes: { first_name: ['Ana', 'Luz'] } }),
        entry({ id: 'd', entity: 'patient', changes: { notes: ['x', 'y', 'z'] } }),
        entry({ id: 'e', entity: 'patient', changes: { first_name: 'solo valor' } }),
        entry({ id: 'f', entity: 'progression', changes: { refId: '111' } }),
        entry({ id: 'g', entity: 'meal_check', changes: { date: null, mealType: null, status: null } })
    ];
    const html = av.listHtml(rows);
    assert.equal((html.match(/<li class="audit-entry /g) || []).length, rows.length, 'todas las filas están');
    assert.match(html, /Ana → Luz/, 'un par se muestra antes → después');
    assert.match(html, /solo valor/, 'un valor suelto se muestra solo');
});
