// Fila de la tabla de pacientes (08/11): textos de cada celda. Puro: sin pantalla. Datos ficticios.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { rowData, initialsOf, decimal1, dateDmy } = require('../../frontend/public/js/patient-row');

test('iniciales de nombre y apellido; sin apellido, solo la inicial del nombre; vacío, «?»', () => {
    assert.equal(initialsOf({ firstName: 'Ana', lastName: 'Prueba' }), 'AP');
    assert.equal(initialsOf({ firstName: 'Ana', lastName: '' }), 'A');
    assert.equal(initialsOf({ firstName: '', lastName: '' }), '?');
});

test('un decimal con coma; dato ausente o inválido, «—»', () => {
    assert.equal(decimal1(65), '65,0');
    assert.equal(decimal1(23.94), '23,9');
    assert.equal(decimal1('65'), '65,0');
    assert.equal(decimal1(null), '—');
    assert.equal(decimal1(undefined), '—');
    assert.equal(decimal1('abc'), '—');
});

test('fecha AAAA-MM-DD se muestra DD/MM/AAAA; sin fecha, «—»', () => {
    assert.equal(dateDmy('2026-11-08'), '08/11/2026');
    assert.equal(dateDmy('2026-11-08 10:15:00'), '08/11/2026');
    assert.equal(dateDmy(null), '—');
    assert.equal(dateDmy('no-es-fecha'), '—');
});

test('la fila trae cada celda con su texto', () => {
    const fila = rowData({
        patient: { firstName: 'Ana', lastName: 'Prueba', email: 'ana.prueba@ejemplo.com' },
        age: 36, sexLabel: 'Femenino', latestMetrics: { weight: 65, bmi: 23.94 },
        activePlan: true, lastRecordDate: '2026-11-08', stale: null
    });
    assert.deepEqual(fila, {
        initials: 'AP', name: 'Ana Prueba', email: 'ana.prueba@ejemplo.com', planActive: true,
        age: '36', sex: 'Femenino', weight: '65,0', bmi: '23,9', lastRecord: '08/11/2026', stale: ''
    });
});

test('sin mediciones ni edad ni sexo: guiones, sin inventar valores', () => {
    const fila = rowData({
        patient: { firstName: 'Beto', lastName: 'Sin datos' }, age: null, sexLabel: null,
        latestMetrics: null, activePlan: false, lastRecordDate: null, stale: null
    });
    assert.equal(fila.age, '—');
    assert.equal(fila.sex, '—');
    assert.equal(fila.weight, '—');
    assert.equal(fila.bmi, '—');
    assert.equal(fila.lastRecord, '—');
    assert.equal(fila.planActive, false);
    assert.equal(fila.email, '');
});

test('la etiqueta «Sin registro» pasa tal cual a la fila', () => {
    const fila = rowData({
        patient: { firstName: 'Carla', lastName: 'Ficticia' }, age: 34, sexLabel: 'Femenino',
        latestMetrics: { weight: 65, bmi: 23.9 }, activePlan: false,
        lastRecordDate: '2026-09-24', stale: 'Sin registro hace 45 días'
    });
    assert.equal(fila.stale, 'Sin registro hace 45 días');
});

test('un nombre largo llega completo: el recorte lo hace el CSS, no el dato', () => {
    const fila = rowData({
        patient: { firstName: 'María Fernanda de los Ángeles', lastName: 'Gutiérrez Villalba Rodríguez' },
        age: 50, sexLabel: 'Femenino', latestMetrics: null, activePlan: false, lastRecordDate: null, stale: null
    });
    assert.equal(fila.name, 'María Fernanda de los Ángeles Gutiérrez Villalba Rodríguez');
    assert.equal(fila.initials, 'MG');
});
