// Patient portal, "Mis récords" (a fixed card of the Progreso screen): the best weight, the most reps and the
// estimated 1RM of each exercise, with the day each one was set. The server answers only with this patient's series.
(function () {
    'use strict';

    const { api, el } = window.PortalApi;

    const number = (value) => String(value).replace('.', ',');
    const dayOf = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7);

    // One line per kind of record, with what was lifted and the day it was lifted
    function linesOf(best) {
        const lines = [];
        if (best.heaviest) lines.push(`Mejor peso: ${number(best.heaviest.value)} kg × ${best.heaviest.reps} (${dayOf(best.heaviest.date)})`);
        lines.push(`Más repeticiones: ${best.mostReps.value} con ${number(best.mostReps.weightKg)} kg (${dayOf(best.mostReps.date)})`);
        if (best.bestE1rm) lines.push(`1RM estimado: ${number(best.bestE1rm.value)} kg (${dayOf(best.bestE1rm.date)})`);
        return lines;
    }

    async function card() {
        const box = el('section', { class: 'card records-card' }, el('h2', { text: 'Mis récords' }));
        try {
            const bests = await api('/portal-api/workout/records');
            if (!bests.length) {
                box.append(el('p', { class: 'muted', text: 'Todavía no hay récords: aparecen cuando terminás un entrenamiento.' }));
            }
            for (const best of bests) {
                box.append(el('article', { class: 'record' },
                    el('h3', { text: best.name || 'Ejercicio' }),
                    el('ul', {}, ...linesOf(best).map(text => el('li', { text })))));
            }
        } catch (err) {
            box.append(el('p', { class: 'muted', text: 'No se pudieron cargar los récords.' }));
        }
        return box;
    }

    window.PortalRecords = { card };
})();
