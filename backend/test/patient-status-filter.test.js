// Tablero de pacientes (08/11): filtro por el estado manual. Sin estado = activo. Datos ficticios.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { filterByStatus, countByStatus, statusOf, FILTERS } = require('../../frontend/public/js/patient-status-filter');

const PACIENTES = [
    { id: 'a', status: 'active' },
    { id: 'b', status: 'inactive' },
    { id: 'c', status: 'archived' },
    { id: 'd' },                         // sin estado: activo
    { id: 'e', status: 'active' }
];
const ids = (list) => list.map(p => p.id);

test('sin estado cuenta como activo', () => {
    assert.equal(statusOf({ id: 'x' }), 'active');
    assert.equal(statusOf({ id: 'x', status: null }), 'active');
    assert.equal(statusOf({ id: 'x', status: 'inactive' }), 'inactive');
});

test('el filtro «todos» devuelve todos y no cambia el orden', () => {
    assert.deepEqual(ids(filterByStatus(PACIENTES, 'all')), ['a', 'b', 'c', 'd', 'e']);
    assert.deepEqual(ids(filterByStatus(PACIENTES)), ['a', 'b', 'c', 'd', 'e']);
});

test('activos incluye a los que no tienen estado; inactivos y archivados solo los suyos', () => {
    assert.deepEqual(ids(filterByStatus(PACIENTES, 'active')), ['a', 'd', 'e']);
    assert.deepEqual(ids(filterByStatus(PACIENTES, 'inactive')), ['b']);
    assert.deepEqual(ids(filterByStatus(PACIENTES, 'archived')), ['c']);
});

test('un filtro desconocido muestra todos (no esconde pacientes)', () => {
    assert.equal(filterByStatus(PACIENTES, 'raro').length, 5);
});

test('los contadores suman por estado y el total', () => {
    assert.deepEqual(countByStatus(PACIENTES), { all: 5, active: 3, inactive: 1, archived: 1 });
    assert.deepEqual(countByStatus([]), { all: 0, active: 0, inactive: 0, archived: 0 });
});

test('no modifica la lista original', () => {
    const copia = PACIENTES.slice();
    filterByStatus(PACIENTES, 'inactive');
    assert.deepEqual(PACIENTES, copia);
});

test('las opciones del filtro son las esperadas', () => {
    assert.deepEqual(FILTERS, ['all', 'active', 'inactive', 'archived']);
});

// Al entrar a Pacientes se ven solo los activos (08/11): el filtro inicial es «active»
const { DEFAULT_FILTER, emptyState } = require('../../frontend/public/js/patient-status-filter');

test('el filtro inicial es «Activos»', () => {
    assert.equal(DEFAULT_FILTER, 'active');
});

test('lista vacía sin pacientes: invita a agregar el primero', () => {
    const e = emptyState({ filter: 'active', search: '', counts: { all: 0, active: 0, inactive: 0, archived: 0 } });
    assert.equal(e.title, 'Todavía no hay pacientes');
    assert.match(e.hint, /Agregá tu primer paciente/);
});

test('sin activos pero con otros: dice «No hay pacientes en Activos» y no invita a agregar', () => {
    const e = emptyState({ filter: 'active', search: '', counts: { all: 2, active: 0, inactive: 2, archived: 0 } });
    assert.equal(e.title, 'No hay pacientes en Activos');
    assert.equal(e.hint, '');
});

test('búsqueda que solo coincide con inactivos: lo sugiere y dice dónde está', () => {
    const e = emptyState({ filter: 'active', search: 'Beto', counts: { all: 1, active: 0, inactive: 1, archived: 0 } });
    assert.equal(e.title, 'No hay pacientes en Activos que coincidan con «Beto»');
    assert.match(e.hint, /1 en Inactivos/);
    assert.doesNotMatch(e.hint, /Agregá/);
});

test('búsqueda sin coincidencias en ningún estado', () => {
    const e = emptyState({ filter: 'active', search: 'Zzz', counts: { all: 0, active: 0, inactive: 0, archived: 0 } });
    assert.equal(e.title, 'Ningún paciente coincide con la búsqueda');
    assert.equal(e.hint, '');
});

test('en «Inactivos» sin nadie: dice que no hay pacientes en ese estado', () => {
    const e = emptyState({ filter: 'inactive', search: '', counts: { all: 3, active: 3, inactive: 0, archived: 0 } });
    assert.equal(e.title, 'No hay pacientes en Inactivos');
    assert.equal(e.hint, '');
});

test('en «Todos» sin pacientes: invita a agregar', () => {
    const e = emptyState({ filter: 'all', search: '', counts: { all: 0, active: 0, inactive: 0, archived: 0 } });
    assert.equal(e.title, 'Todavía no hay pacientes');
});
