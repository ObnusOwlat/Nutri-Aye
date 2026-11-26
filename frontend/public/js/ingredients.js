/**
 * ingredients.js - "Alimentos" tab: the consultorio's own foods, or the shared
 * catalog (USDA + basic, ~8.200 foods) searched page by page in the server.
 * Rows: ingredient-list.js · profile: ingredient-detail.js · form: ingredient-form.js
 * · CSV/JSON: ingredient-import.js · filter tree (group, origen, form): ingredient-filters.js
 */

const Ingredients = (function() {
    const PAGE_SIZE = 30;
    let view = 'own';          // 'own' | 'catalog'
    let source = '';
    let query = '';
    let page = 1;
    let searchTimer = null;
    let requestSeq = 0;
    let list, pager, chips, filters;

    const plain = (text) => String(text || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

    function init() {
        list = document.getElementById('ingredients-list');
        pager = document.getElementById('ingredients-pager');
        chips = document.getElementById('ingredient-filter-chips');
        IngredientList.bind(list);
        // Celular: los filtros arrancan colapsados y se abren con el botón «Filtros» (como en Recetas)
        document.getElementById('ingredient-filters-toggle')?.addEventListener('click', (e) => {
            const open = document.querySelector('#tab-ingredients .ingredients').classList.toggle('ingredients--filters-open');
            e.currentTarget.setAttribute('aria-expanded', open);
        });
        filters = IngredientFilters.create(document.getElementById('ingredient-filters'), () => render(1));
        chips?.addEventListener('click', (e) => {
            const chip = e.target.closest('[data-remove]');
            if (chip) filters.remove(chip.dataset.remove);
        });

        document.getElementById('btn-add-ingredient')?.addEventListener('click', IngredientForm.showAdd);
        document.querySelector('.catalog-views')?.addEventListener('click', (e) => {
            const button = e.target.closest('[data-view]');
            if (button) setView(button.dataset.view);
        });
        document.getElementById('ingredient-search')?.addEventListener('input', (e) => {
            query = e.target.value.trim();
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => render(1), view === 'catalog' ? 300 : 0);
        });
        document.getElementById('ingredient-source')?.addEventListener('change', (e) => { source = e.target.value; render(1); });
        pager?.addEventListener('click', (e) => {
            const target = e.target.closest('[data-page]');
            if (target) render(Number(target.dataset.page));
        });
        State.subscribe('ingredients:updated', () => { if (view === 'own') render(page); });
        render(1);
    }

    function setView(next) {
        view = next;
        document.querySelectorAll('.catalog-views [data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
        document.getElementById('ingredient-source')?.classList.toggle('hidden', view !== 'catalog');
        document.getElementById('ingredient-search').placeholder = view === 'catalog'
            ? 'Buscar en el catálogo (en español o inglés)...' : 'Buscar en mis alimentos...';
        render(1);
    }

    function render(pageNumber) {
        page = pageNumber;
        const seq = ++requestSeq; // every view invalidates pending catalog answers, including errors
        if (chips) chips.innerHTML = filters.summaryHtml();
        return view === 'own' ? renderOwn() : renderCatalog(seq);
    }

    // Own foods: already in memory, filtered here
    function renderOwn() {
        const words = plain(query).split(/\s+/).filter(Boolean);
        const searched = State.getIngredients()
            .filter(i => !i.source || i.source === 'user')
            .filter(i => words.every(w => plain(i.name).includes(w)));
        filters.setCounts(filters.countLocal(searched));
        const own = searched.filter(filters.matches).sort((a, b) => a.name.localeCompare(b.name, 'es'));
        list.innerHTML = IngredientList.listHtml(own, {
            editable: true,
            compact: true,
            empty: query || filters.active() ? 'Ningún alimento propio coincide' : 'Todavía no cargaste alimentos propios. Agregalos o duplicá uno del catálogo.'
        });
        pager.innerHTML = own.length ? `<span>${UI.plural(own.length, 'alimento propio', 'alimentos propios')}</span>` : '';
    }

    // Catalog: searched in the server (accents and word order do not matter)
    async function renderCatalog(seq) {
        list.innerHTML = '<p class="text-muted">Buscando...</p>';
        try {
            const result = await IngredientSearch.search({ query, source, scope: 'catalog', filters: filters.query(), page, limit: PAGE_SIZE });
            if (seq !== requestSeq) return;
            const { foods, pagination, facets } = result;
            if (facets) filters.setCounts(facets);
            const hidden = FoodPrefs.hideImported() && facets ? facets.total - facets.py : 0;
            const empty = hidden > 0
                ? `No hay alimentos de Paraguay que coincidan. Hay ${UI.plural(hidden, 'importado oculto', 'importados ocultos')}: desmarcá «Ocultar importados» para verlos.`
                : 'Ningún alimento del catálogo coincide con la búsqueda';
            list.innerHTML = IngredientList.listHtml(foods, { compact: true, empty });
            pager.innerHTML = IngredientList.pagerHtml(pagination);
        } catch (error) {
            if (seq === requestSeq) list.innerHTML = `<p class="text-muted">${UI.escapeHtml(error.message || 'Error al buscar')}</p>`;
        }
    }

    document.addEventListener('DOMContentLoaded', init);

    return { setView };
})();
