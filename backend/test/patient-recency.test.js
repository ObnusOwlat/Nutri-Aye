// Etiqueta «Sin registro hace N días» (08/11): 30 días o más desde el último registro; no en archivados. Datos ficticios.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { staleLabel, daysBetween, STALE_DAYS } = require('../../frontend/public/js/patient-recency');

const HOY = '2026-11-08';
const hace = (n) => {
    const d = new Date(Date.UTC(2026, 10, 8) - n * 24 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
};

test('el umbral son 30 días', () => {
    assert.equal(STALE_DAYS, 30);
});

test('días entre dos fechas, sin depender de la hora', () => {
    assert.equal(daysBetween('2026-10-09', HOY), 30);
    assert.equal(daysBetween(HOY, HOY), 0);
});

test('30 días o más: muestra la etiqueta con el número', () => {
    assert.equal(staleLabel({ status: 'active', lastRecordDate: hace(30) }, HOY), 'Sin registro hace 30 días');
    assert.equal(staleLabel({ status: 'inactive', lastRecordDate: hace(120) }, HOY), 'Sin registro hace 120 días');
});

test('29 días o menos: no muestra nada', () => {
    assert.equal(staleLabel({ status: 'active', lastRecordDate: hace(29) }, HOY), null);
    assert.equal(staleLabel({ status: 'active', lastRecordDate: HOY }, HOY), null);
});

test('en archivados no muestra la etiqueta', () => {
    assert.equal(staleLabel({ status: 'archived', lastRecordDate: hace(400) }, HOY), null);
});

test('sin fecha de último registro no muestra nada', () => {
    assert.equal(staleLabel({ status: 'active', lastRecordDate: null }, HOY), null);
    assert.equal(staleLabel({ status: 'active' }, HOY), null);
});

test('sin estado cuenta como activo', () => {
    assert.equal(staleLabel({ lastRecordDate: hace(45) }, HOY), 'Sin registro hace 45 días');
});

test('acepta fecha con hora y la toma por el día', () => {
    assert.equal(staleLabel({ status: 'active', lastRecordDate: `${hace(31)} 10:15:00` }, HOY), 'Sin registro hace 31 días');
});

// Al guardar un registro, la etiqueta se corrige sin recargar (08/11)
const { withRecordDate } = require('../../frontend/public/js/patient-recency');

test('guardar un registro reciente quita la etiqueta sin recargar', () => {
    const paciente = { status: 'active', lastRecordDate: hace(45) };
    const nuevo = withRecordDate(paciente, HOY);
    assert.equal(nuevo.lastRecordDate, HOY);
    assert.equal(staleLabel(nuevo, HOY), null);
});

test('un registro con fecha más vieja no baja el último registro', () => {
    const paciente = { status: 'active', lastRecordDate: hace(3) };
    assert.equal(withRecordDate(paciente, hace(40)).lastRecordDate, hace(3));
});

test('sin fecha de último registro, toma la del registro guardado', () => {
    assert.equal(withRecordDate({ status: 'active' }, hace(2)).lastRecordDate, hace(2));
});

test('no modifica el paciente original y acepta fecha con hora', () => {
    const paciente = { status: 'active', lastRecordDate: hace(45) };
    const nuevo = withRecordDate(paciente, `${HOY} 09:30:00`);
    assert.equal(paciente.lastRecordDate, hace(45));
    assert.equal(nuevo.lastRecordDate, HOY);
});

test('sin fecha válida devuelve el paciente igual', () => {
    const paciente = { status: 'active', lastRecordDate: hace(45) };
    assert.equal(withRecordDate(paciente, null), paciente);
    assert.equal(withRecordDate(paciente, 'no-es-fecha'), paciente);
});
