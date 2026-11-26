// Textos de una fila del recetario: alimentos, kcal y macros. Puro: no toca la pantalla.
// Los alérgenos (chips y «+N») están en allergen-chips.js, compartido con Alimentos.
(function (root) {
    'use strict';
    const MAX_FOOD_NAMES = 4;  // nombres de alimentos en el resumen; el resto, «…»

    const thousands = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    const plural = (n, singular, pluralForm) => `${thousands(n)} ${n === 1 ? singular : pluralForm}`;

    // «Base común · 6 alimentos · A, B, C, D…» (el resumen cuenta todos y nombra los primeros)
    function foodsLine({ count = 0, isCatalog = false, names = [] } = {}) {
        const list = Array.isArray(names) ? names : [];
        const parts = [];
        if (isCatalog) parts.push('Base común');
        parts.push(plural(count, 'alimento', 'alimentos'));
        if (list.length) {
            const first = list.slice(0, MAX_FOOD_NAMES).map(n => String(n).split(',')[0].trim()).join(', ');
            parts.push(first + (list.length > MAX_FOOD_NAMES ? '…' : ''));
        }
        return parts.join(' · ');
    }

    function kcalText(calories) {
        return `${thousands(Math.round(Number(calories) || 0))} kcal`;
    }

    function macrosText(n) {
        const r = (v) => Math.round(Number(v) || 0);
        return `P ${r(n?.protein)} · C ${r(n?.carbs)} · G ${r(n?.fat)} g`;
    }

    const api = { foodsLine, kcalText, macrosText };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.RecipeRow = api;
})(globalThis);
