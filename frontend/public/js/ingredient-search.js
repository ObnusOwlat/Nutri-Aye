// Shared query for the food catalog and recipe picker. Each screen owns its request sequence and rendering.
const IngredientSearch = (function() {
    async function search({ query = '', source = '', scope = '', filters = {}, page = 1, limit = 30 } = {}) {
        const params = new URLSearchParams();
        if (scope) params.set('scope', scope);
        if (query) params.set('search', query);
        if (source) params.set('source', source);
        for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
        const listParams = new URLSearchParams(params);
        listParams.set('page', page);
        listParams.set('limit', limit);
        const [res, facets] = await Promise.all([
            fetch(`/api/ingredients?${listParams}`),
            fetch(`/api/ingredients/facets?${params}`).then(r => r.ok ? r.json() : null).catch(() => null)
        ]);
        const json = await res.json().catch(() => null);
        if (!res.ok || json?.success === false) throw new Error(json?.error || 'No se pudieron buscar los alimentos');
        if (!Array.isArray(json?.data)) throw new Error('La búsqueda de alimentos devolvió una respuesta inválida');
        return { foods: json.data, pagination: json.pagination, facets: facets?.success ? facets.data : null };
    }
    return { search };
})();
