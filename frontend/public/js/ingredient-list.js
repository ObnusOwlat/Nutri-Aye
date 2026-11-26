/**
 * ingredient-list.js - Rows of foods (own list and catalog results) and the pager
 */

const IngredientList = (function() {
    const round = (n) => UI.formatDecimal(n || 0, 1);

    // pick: the recipe editor's search, with "+" to add (or "✓" if already in the recipe)
    // 1000 mL se lee mejor como "1 L", y 1000 g como "1 kg".
    function formatPack(amount, unit) {
        if (!unit) return UI.formatNumber(amount);
        if (amount >= 1000) {
            const grande = unit === 'mL' ? 'L' : 'kg';
            return `${UI.formatDecimal(amount / 1000, 2).replace(/[.,]00$/, '')} ${grande}`;
        }
        return `${UI.formatNumber(amount)} ${unit}`;
    }

    // Lista de la pestaña Alimentos (compact): hasta 3 alérgenos y un «+N» que nombra el resto (título y aria-label).
    // El selector del editor de recetas no lo usa: sigue mostrando todos, como antes.
    function plainAllergens(allergens) {
        return (allergens || []).map(a => ` <span class="allergen-chip" title="Alérgeno">${UI.escapeHtml(a.label)}</span>`).join('');
    }

    function compactAllergens(allergens) {
        const labels = (allergens || []).map(a => a.label);
        const c = AllergenChips.allergenChips(labels);
        const hint = AllergenChips.allergenHint(c.hidden);
        return c.shown.map(l => ` <span class="allergen-chip">${UI.escapeHtml(l)}</span>`).join('')
            + c.hidden.map(l => ` <span class="allergen-chip allergen-chip--extra">${UI.escapeHtml(l)}</span>`).join('')
            + (c.more ? ` <span class="allergen-chip allergen-chip--more" title="${UI.escapeHtml(hint)}" aria-label="${UI.escapeHtml(hint)}">+${c.more}</span>` : '');
    }

    function rowHtml(ing, { editable, pick, picked, compact = false }) {
        const source = ing.source && ing.source !== 'user' ? `<span class="food-row__source">${UI.escapeHtml(UI.label('source', ing.source))}</span>` : '';
        // La marca va antes del nombre: en los productos de góndola el nombre
        // solo no alcanza ("Soja sabor Natural" puede ser de cualquiera).
        const brand = ing.brand ? `<span class="food-row__brand">${UI.escapeHtml(ing.brand)}</span> ` : '';
        // El envase: lo que dice la góndola. No es la porción.
        const pack = ing.packageAmount
            ? `<span class="food-row__pack" title="Tamaño del envase">${UI.escapeHtml(formatPack(ing.packageAmount, ing.packageUnit))}</span>` : '';
        const py = ing.availablePy ? '<span class="food-py" title="Se consigue en Paraguay">⭐</span> ' : '';
        return `
            <li class="food-row" data-id="${UI.escapeHtml(ing.id)}">
                <button class="food-row__main" type="button" data-action="detail">
                    <span class="category-badge category-badge--${UI.escapeHtml(ing.category)}">${UI.escapeHtml(UI.label('ingredientCategory', ing.category))}</span>
                    <span class="food-row__name">${compact ? `<span class="food-row__text">${py}${brand}${UI.escapeHtml(ing.name)}${pack}${source}</span>${compactAllergens(ing.allergens)}` : `${py}${brand}${UI.escapeHtml(ing.name)}${pack}${source}${plainAllergens(ing.allergens)}`}</span>
                    <span class="food-row__kcal">${UI.formatNumber(Math.round(ing.kcalPer100g || 0))} kcal</span>
                    <span class="food-row__macros">P ${round(ing.proteinPer100g)} · C ${round(ing.carbsPer100g)} · G ${round(ing.fatPer100g)} g</span>
                </button>
                ${editable ? `
                    <span class="food-row__actions">
                        <button class="btn btn--secondary btn--sm" type="button" data-action="edit">Editar</button>
                        <button class="btn btn--quiet-danger btn--sm" type="button" data-action="deactivate">Desactivar</button>
                    </span>` : ''}
                ${pick ? `
                    <span class="food-row__actions">
                        ${picked?.has(ing.id)
                            ? '<span class="food-row__picked" title="Ya está en la receta">✓ agregado</span>'
                            : '<button class="btn btn--primary btn--sm" type="button" data-action="add" title="Agregar a la receta">+ Agregar</button>'}
                    </span>` : ''}
            </li>`;
    }

    function listHtml(items, { editable = false, pick = false, picked = null, compact = false, empty = 'No se encontraron alimentos' } = {}) {
        if (!items.length) return `<div class="empty-state"><p class="empty-state__text">${UI.escapeHtml(empty)}</p></div>`;
        // En la pestaña, la nota «Valores por 100 g» va en la línea de los chips (index.html): aquí no se repite
        return `${compact ? '' : '<p class="food-list__note">Valores por 100 g</p>'}<ul class="food-list ${pick ? 'food-list--pick' : ''} ${compact ? 'food-list--compact' : ''}">${items.map(i => rowHtml(i, { editable, pick, picked, compact })).join('')}</ul>`;
    }

    function pagerHtml({ page, totalPages, total }) {
        if (!totalPages || totalPages <= 1) return total ? `<span>${UI.plural(total, 'alimento')}</span>` : '';
        return `
            <button class="btn btn--secondary btn--sm" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>Anterior</button>
            <span>Página ${UI.formatNumber(page)} de ${UI.formatNumber(totalPages)} · ${UI.plural(total, 'alimento')}</span>
            <button class="btn btn--secondary btn--sm" data-page="${page + 1}" ${page >= totalPages ? 'disabled' : ''}>Siguiente</button>`;
    }

    // Row clicks: detail, edit, deactivate (own foods); add (recipe editor: onAdd(id))
    function bind(container, { onAdd } = {}) {
        container.addEventListener('click', (e) => {
            const row = e.target.closest('.food-row');
            const action = e.target.closest('[data-action]')?.dataset.action;
            if (!row || !action) return;
            if (action === 'detail') IngredientDetail.open(row.dataset.id);
            if (action === 'edit') IngredientForm.showEdit(row.dataset.id);
            if (action === 'deactivate') IngredientForm.confirmDeactivate(row.dataset.id);
            if (action === 'add') onAdd?.(row.dataset.id);
        });
    }

    return { listHtml, pagerHtml, bind };
})();
