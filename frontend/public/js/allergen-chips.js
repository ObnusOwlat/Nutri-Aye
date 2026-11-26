// Alérgenos en una fila de lista: hasta 3 chips; el «+N» nombra los que no entran. Puro: no toca la pantalla.
// Misma lógica que recipe-row.js del recetario (PR de Recetas).
(function (root) {
    'use strict';
    const MAX_CHIPS = 3;

    // labels: nombres de alérgenos en el orden que llegan. shown: los que entran; hidden: el resto
    function allergenChips(labels, max = MAX_CHIPS) {
        const all = Array.isArray(labels) ? labels : [];
        return { shown: all.slice(0, max), hidden: all.slice(max), more: Math.max(0, all.length - max) };
    }

    // «También: maní, soja»: título y aria-label del «+N». Sin ocultos, vacío.
    function allergenHint(hidden) {
        const list = Array.isArray(hidden) ? hidden : [];
        return list.length ? `También: ${list.join(', ')}` : '';
    }

    const api = { allergenChips, allergenHint };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.AllergenChips = api;
})(globalThis);
