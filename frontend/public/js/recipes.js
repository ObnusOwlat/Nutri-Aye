/**
 * recipes.js - Recetario, laid out like the Alimentos tab: filters at the left
 * (meal and "sin alérgeno", with counts), search by recipe or food name, and one
 * row per recipe. The editor lives in recipe-editor.js (same tab, full width).
 */

const Recipes = (function() {
    const meals = new Set();      // chosen categories (none = all)
    const without = new Set();    // allergens the recipe must not have
    const allergenLabels = new Map(); // allergen code -> label, for the chips
    let query = '';
    let el = {};
    const canCopy = () => ['admin', 'nutricionista'].includes(Auth.current()?.role);
    // The whole recipe book used to render at once: with 194 recipes the page was
    // over 12.000 px tall. It now grows by demand, and any filter change starts over.
    const PAGE = 40;
    let limit = PAGE;

    const plain = (text) => String(text || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
    const mealName = (id) => RecipeEditor.CATEGORIES.find(c => c.id === id)?.name || id;
    const foodsOf = (recipe) => (recipe.ingredients || []).map(ri => State.getIngredient(ri.ingredientId)).filter(Boolean);

    // allergen code -> label, of every food in the recipe
    function allergensOf(recipe) {
        const found = new Map();
        for (const food of foodsOf(recipe)) for (const a of food.allergens || []) found.set(a.allergen, a.label);
        return found;
    }

    function init() {
        el = {
            filters: document.getElementById('recipe-filters'),
            chips: document.getElementById('recipe-filter-chips'),
            list: document.getElementById('recipes-list'),
            count: document.getElementById('recipes-count')
        };
        if (!el.list) return;
        document.getElementById('btn-add-recipe')?.addEventListener('click', () => RecipeEditor.open(null));
        document.getElementById('recipe-search')?.addEventListener('input', (e) => { query = e.target.value.trim(); limit = PAGE; render(); });
        el.filters.addEventListener('change', (e) => {
            const box = e.target;
            const set = box.dataset.meal ? meals : box.dataset.without ? without : null;
            if (!set) return;
            const key = box.dataset.meal || box.dataset.without;
            box.checked ? set.add(key) : set.delete(key);
            limit = PAGE; render();
        });
        el.filters.addEventListener('click', (e) => {
            if (!e.target.closest('[data-clear]')) return;
            meals.clear(); without.clear(); limit = PAGE; render();
        });
        el.chips.addEventListener('click', (e) => {
            const chip = e.target.closest('[data-remove]');
            if (!chip) return;
            const [kind, key] = chip.dataset.remove.split(':');
            (kind === 'meal' ? meals : without).delete(key);
            limit = PAGE; render();
        });
        el.list.addEventListener('click', handleListClick);
        // Phone: the filters are folded behind a button
        document.getElementById('recipe-filters-toggle')?.addEventListener('click', (e) => {
            const open = document.getElementById('recipes-list-view').classList.toggle('recipes--filters-open');
            e.currentTarget.setAttribute('aria-expanded', open);
        });
        State.subscribe('recipes:updated', render);
        render();
    }

    function matchesSearch(recipe) {
        const words = plain(query).split(/\s+/).filter(Boolean);
        if (!words.length) return true;
        const text = plain([recipe.name, ...foodsOf(recipe).map(f => f.name)].join(' '));
        return words.every(w => text.includes(w));
    }

    const hasNone = (recipe) => { const a = allergensOf(recipe); return [...without].every(code => !a.has(code)); };

    function render() {
        if (!el.list) return;
        const searched = State.getRecipes().filter(matchesSearch);
        const shown = searched
            .filter(r => !meals.size || meals.has(r.category))
            .filter(hasNone)
            .sort((a, b) => a.name.localeCompare(b.name, 'es'));
        el.filters.innerHTML = filtersHtml(searched);
        el.chips.innerHTML = chipsHtml();
        const page = shown.slice(0, limit);
        const rest = shown.length - page.length;
        el.list.innerHTML = shown.length
            ? `<ul class="food-list recipe-list">${page.map(rowHtml).join('')}</ul>${rest > 0
                ? `<div class="recipe-list__more"><button type="button" class="btn btn--secondary" id="btn-more-recipes">Ver ${Math.min(rest, PAGE)} más de ${UI.plural(rest, 'receta')}</button></div>`
                : ''}`
            : emptyHtml();
        el.count.innerHTML = shown.length ? `<span>${UI.plural(shown.length, 'receta')}</span>` : '';
        document.getElementById('btn-more-recipes')?.addEventListener('click', () => { limit += PAGE; render(); });
    }

    function emptyHtml() {
        const text = State.getRecipes().length ? 'Ninguna receta coincide con la búsqueda o los filtros' : 'Todavía no hay recetas. Creá la primera con «+ Crear receta».';
        return `<div class="empty-state"><p class="empty-state__text">${UI.escapeHtml(text)}</p></div>`;
    }

    // Counts: meals over the searched recipes (with the allergen filter);
    // allergens over the searched recipes of the chosen meals
    function filtersHtml(searched) {
        const byMeal = searched.filter(hasNone);
        const inMeals = searched.filter(r => !meals.size || meals.has(r.category));
        const allergens = new Map(); // code -> { label, n }
        for (const r of inMeals) for (const [code, label] of allergensOf(r)) {
            allergenLabels.set(code, label);
            const entry = allergens.get(code) || allergens.set(code, { label, n: 0 }).get(code);
            entry.n++;
        }
        for (const code of without) if (!allergens.has(code)) allergens.set(code, { label: allergenLabels.get(code) || code, n: 0 });
        const row = (attr, key, label, n, checked) => `
            <li class="food-filters__row">
                <label><input type="checkbox" data-${attr}="${UI.escapeHtml(key)}" ${checked ? 'checked' : ''}> ${UI.escapeHtml(label)}</label>
                <span class="food-filters__n">${UI.formatNumber(n)}</span>
            </li>`;
        return `
            <div class="food-filters__head">
                <h4>Filtros</h4>
                ${meals.size || without.size ? '<button type="button" class="btn btn--secondary btn--sm" data-clear>Limpiar</button>' : ''}
            </div>
            <h5>Comida</h5>
            <ul class="food-filters__tree">${RecipeEditor.CATEGORIES.map(c =>
                row('meal', c.id, c.name, byMeal.filter(r => r.category === c.id).length, meals.has(c.id))).join('')}</ul>
            <h5>Sin alérgeno</h5>
            <ul class="food-filters__tree">${[...allergens].sort((a, b) => a[1].label.localeCompare(b[1].label, 'es')).map(([code, a]) =>
                row('without', code, `Sin ${a.label}`, a.n, without.has(code))).join('') || '<li class="text-muted">Ninguna receta tiene alérgenos</li>'}</ul>
            <p class="food-filters__note">Los alérgenos salen del nombre de cada alimento: revisá las etiquetas.</p>`;
    }

    function chipsHtml() {
        const chips = [...[...meals].map(m => [`meal:${m}`, mealName(m)]),
            ...[...without].map(code => [`without:${code}`, `Sin ${allergenLabels.get(code) || code}`])];
        return chips.map(([key, text]) => `<button type="button" class="food-filters__chip" data-remove="${UI.escapeHtml(key)}">${UI.escapeHtml(text)} ×</button>`).join('');
    }

    // Una fila: Comida · Nombre con alérgenos · Alimentos (cortado) · kcal · P·C·G · acciones. Textos en recipe-row.js
    function rowHtml(recipe) {
        const n = recipe.nutrition || { calories: 0, protein: 0, carbs: 0, fat: 0 };
        const foods = foodsOf(recipe);
        const allergens = AllergenChips.allergenChips([...allergensOf(recipe).values()]);
        // En escritorio se ven 3 y el «+N» nombra el resto (título y aria-label); en celular se ven todos (CSS)
        const hint = AllergenChips.allergenHint(allergens.hidden);
        const chips = allergens.shown.map(label => `<span class="allergen-chip">${UI.escapeHtml(label)}</span>`).join('')
            + allergens.hidden.map(label => `<span class="allergen-chip allergen-chip--extra">${UI.escapeHtml(label)}</span>`).join('')
            + (allergens.more ? `<span class="allergen-chip allergen-chip--more" title="${UI.escapeHtml(hint)}" aria-label="${UI.escapeHtml(hint)}">+${allergens.more}</span>` : '');
        const foodsText = RecipeRow.foodsLine({ count: (recipe.ingredients || []).length, isCatalog: !!recipe.isCatalog, names: foods.map(f => f.name) });
        return `
            <li class="food-row recipe-row" data-id="${UI.escapeHtml(recipe.id)}">
                <button class="food-row__main recipe-row__main" type="button" data-action="edit" title="Abrir la receta">
                    <span class="category-badge category-badge--${UI.escapeHtml(recipe.category)}">${UI.escapeHtml(mealName(recipe.category))}</span>
                    <span class="recipe-row__name">
                        <span class="food-row__name">${UI.recipeName(recipe.name)}</span>${chips}
                    </span>
                    <span class="recipe-row__foods" title="${UI.escapeHtml(foodsText)}">${UI.escapeHtml(foodsText)}</span>
                    <span class="food-row__kcal">${UI.escapeHtml(RecipeRow.kcalText(n.calories))}</span>
                    <span class="food-row__macros">${UI.escapeHtml(RecipeRow.macrosText(n))}</span>
                </button>
                <span class="food-row__actions recipe-row__actions-compact">
                    <button class="btn btn--secondary btn--sm" type="button" data-action="print" title="Imprimir la receta para el paciente"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8" rx="1"/></svg></button>
                    ${recipe.isCatalog ? (canCopy() ? '<button class="btn btn--secondary btn--sm" type="button" data-action="copy">Copiar a mis recetas</button>' : '') : '<button class="btn btn--quiet-danger btn--sm" type="button" data-action="deactivate">Desactivar</button>'}
                </span>
            </li>`;
    }

    function handleListClick(e) {
        const row = e.target.closest('.recipe-row');
        const action = e.target.closest('[data-action]')?.dataset.action;
        if (!row || !action) return;
        const id = row.dataset.id;
        if (action === 'edit') RecipeEditor.open(id);
        if (action === 'print') PrintRecipe.open(id);
        if (action === 'copy' && canCopy()) {
            State.copyRecipe(id).then(copy => { RecipeEditor.open(copy.id); UI.toastSuccess('Copia creada en mis recetas'); })
                .catch(error => UI.toastError(error.message));
        }
        if (action === 'deactivate') {
            UI.confirmDanger('¿Desactivar esta receta? Deja de aparecer en la lista; los planes que la usan no cambian.', async () => {
                await State.deleteRecipe(id);
                UI.toastSuccess('Receta desactivada');
            });
        }
    }

    return { init };
})();

document.addEventListener('DOMContentLoaded', () => Recipes.init());
