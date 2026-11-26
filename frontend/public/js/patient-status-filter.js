// Tablero de pacientes: filtra por el estado manual (active, inactive, archived). Sin estado cuenta como activo.
// Puro: no toca la pantalla. Un filtro desconocido muestra todos, para no esconder pacientes.
(function (root) {
    'use strict';
    const FILTERS = ['all', 'active', 'inactive', 'archived'];
    const statusOf = (patient) => patient?.status || 'active';

    function filterByStatus(patients, filter = 'all') {
        if (!FILTERS.includes(filter) || filter === 'all') return patients.slice();
        return patients.filter(p => statusOf(p) === filter);
    }

    function countByStatus(patients) {
        const counts = { all: patients.length, active: 0, inactive: 0, archived: 0 };
        for (const p of patients) {
            const s = statusOf(p);
            if (s in counts && s !== 'all') counts[s]++;
        }
        return counts;
    }

    // Al entrar a Pacientes se ven solo los activos; inactivos y archivados, con su filtro
    const DEFAULT_FILTER = 'active';
    const LABELS = { all: 'Todos', active: 'Activos', inactive: 'Inactivos', archived: 'Archivados' };

    // Texto de la lista vacía. counts: cuántos hay por estado (ya filtrados por la búsqueda, si la hay).
    // { title, hint }: el hint invita a agregar solo cuando no hay ningún paciente que mostrar.
    function emptyState({ filter = 'all', search = '', counts }) {
        const c = counts || { all: 0, active: 0, inactive: 0, archived: 0 };
        const f = FILTERS.includes(filter) ? filter : 'all';
        const label = LABELS[f];
        const q = String(search || '').trim();
        if (q) {
            if (c.all === 0) return { title: 'Ningún paciente coincide con la búsqueda', hint: '' };
            if (c[f] > 0 || f === 'all') return { title: `No hay pacientes que coincidan con «${q}»`, hint: '' };
            const otros = ['active', 'inactive', 'archived'].filter(k => k !== f && c[k] > 0);
            const donde = otros.map(k => `${c[k]} en ${LABELS[k]}`).join(', ');
            return { title: `No hay pacientes en ${label} que coincidan con «${q}»`, hint: `Hay ${donde}: elegí ese filtro para verlos` };
        }
        if (f === 'all') {
            return c.all === 0
                ? { title: 'Todavía no hay pacientes', hint: 'Agregá tu primer paciente para empezar' }
                : { title: 'No hay pacientes', hint: '' };
        }
        if (c.all === 0) return { title: 'Todavía no hay pacientes', hint: 'Agregá tu primer paciente para empezar' };
        return { title: `No hay pacientes en ${label}`, hint: '' };
    }

    const api = { FILTERS, DEFAULT_FILTER, statusOf, filterByStatus, countByStatus, emptyState };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.PatientStatusFilter = api;
})(globalThis);
