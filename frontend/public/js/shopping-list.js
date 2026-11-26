// Weekly shopping list: the totals, the market grouping and the packs. Pure: the data comes from the caller,
// never from State, the DOM or the server. Used by the printed list (print-shopping.js), by the portal and,
// through CommonJS, by the backend and its tests.
(function(root) {
    const capitalize = (str) => (str ? str.charAt(0).toUpperCase() + str.slice(1) : '');

    // The week as elements (day, mealType, kind, recipeId | ingredientId, grams, customLines), from the old format
    // (one recipe per meal) when no lists are given
    function itemsOfWeek(week, days, mealTypes) {
        return days.flatMap(day => mealTypes.map(type => week?.[day]?.[type] ? { day, mealType: type, kind: 'recipe', recipeId: week[day][type], customLines: null } : null))
            .filter(Boolean);
    }

    // ingredientId -> grams over the week's meals, one entry per food (in first-use order). items: the week's lists
    // (3b-2c): a recipe adds its own ingredients, or the patient's custom lines when she changed them; a loose food adds its grams.
    // week: the old format (one recipe per meal), used when items are not given
    function build({ week, items, recipes = [], ingredients = [], days, mealTypes }) {
        const recipesById = new Map(recipes.map(recipe => [recipe.id, recipe]));
        const foodsById = new Map(ingredients.map(food => [food.id, food]));
        const grams = new Map();
        const add = (ingredientId, amount) => grams.set(ingredientId, (grams.get(ingredientId) || 0) + (Number(amount) || 0));
        const order = (el) => days.indexOf(el.day) * mealTypes.length + mealTypes.indexOf(el.mealType);
        const list = (items || itemsOfWeek(week, days, mealTypes)).slice().sort((a, b) => order(a) - order(b));
        for (const el of list) {
            if (el.kind === 'food') { add(el.ingredientId, el.grams); continue; }
            const recipe = recipesById.get(el.recipeId);
            const lines = Array.isArray(el.customLines) ? el.customLines : (recipe?.ingredients || []);
            for (const ri of lines) add(ri.ingredientId, ri.grams);
        }
        // Keep first-use order, including ingredients no longer in the catalog.
        return [...grams].map(([ingredientId, total]) => ({
            ingredientId, grams: total, food: foodsById.get(ingredientId) || null
        }));
    }

    // Food name for the patient: without the catalog's notes in parentheses ("(incluye alimentos para …)")
    function displayName(name) {
        return String(name || '').replace(/\s*\([^)]*\)/g, '').replace(/,\s*(?=,)/g, '').replace(/\s*,\s*$/, '').trim();
    }

    // How many packs cover the grams, for goods sold in a fixed size (góndola). null for bulk foods.
    function packOf(food, grams) {
        const size = Number(food?.packageAmount);
        if (!size || size <= 0) return null;
        return { count: Math.ceil(grams / size), size, unit: food.packageUnit || 'g' };
    }

    // "2 × 1 kg" / "3 × 500 g". format(number, decimals) is the caller's number style (comma or dot).
    function packText(pack, format) {
        const big = pack.size >= 1000;
        const unit = big ? (pack.unit === 'mL' ? 'L' : 'kg') : pack.unit;
        const amount = big ? format(pack.size / 1000, 2).replace(/[.,]0+$/, '') : format(pack.size, 0);
        return `${pack.count} × ${amount} ${unit}`;
    }

    // Label of a group value: the labels the app uses, or the value itself capitalized
    const labelOf = (labels, group, value) => labels?.[group]?.[value] || capitalize(String(value).replace(/_/g, ' '));

    // [{ key, name, items: [{ name, brand, grams, pack }] }] in market order: subgroups in the order of the
    // labels, the category for a food without one, "Otros" last. Items sorted by name.
    function groupShopping(totals, labels = {}) {
        const order = Object.keys(labels.foodSubgroup || {});
        const byGroup = new Map();
        for (const { food, grams } of totals) {
            const key = food?.subgroup && food.subgroup !== 'other' ? `s:${food.subgroup}` : `c:${food?.category || 'other'}`;
            if (!byGroup.has(key)) byGroup.set(key, []);
            byGroup.get(key).push({
                name: food ? displayName(food.name) : 'Alimento no disponible',
                brand: food?.brand || null,
                grams,
                pack: packOf(food, grams)
            });
        }
        // Subgrupos en orden de etiquetas; uno sin etiqueta va después de los conocidos (indexOf daría -1);
        // las categorías siguen, y "Otros" queda siempre último
        const rank = (key) => {
            if (key === 'c:other') return order.length + 2;
            if (key.startsWith('c:')) return order.length + 1;
            const i = order.indexOf(key.slice(2));
            return i < 0 ? order.length : i;
        };
        const nameOf = (key) => {
            if (key.startsWith('s:')) return labelOf(labels, 'foodSubgroup', key.slice(2));
            return key === 'c:other' ? 'Otros' : labelOf(labels, 'ingredientCategory', key.slice(2));
        };
        return [...byGroup].sort((a, b) => rank(a[0]) - rank(b[0]))
            .map(([key, items]) => ({ key, name: nameOf(key), items: items.sort((a, b) => a.name.localeCompare(b.name, 'es')) }));
    }

    // The week's elements for a list or a printed plan: its lists (3b-2c) when it has any, otherwise the old format's recipes
    function weekItems({ items, week, days, mealTypes }) {
        const order = (el) => days.indexOf(el.day) * mealTypes.length + mealTypes.indexOf(el.mealType);
        return (items && items.length ? items : itemsOfWeek(week, days, mealTypes)).slice().sort((a, b) => order(a) - order(b));
    }

    const api = { build, displayName, packOf, packText, groupShopping, weekItems };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.ShoppingList = api;
})(typeof window !== 'undefined' ? window : null);
