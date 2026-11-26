/**
 * meal-lines.js - Ingredients of a recipe inside one meal of a patient's plan (3b-2b), as a pure function.
 * A recipe element uses its own lines (customLines, the patient's copy) or the recipe's ingredients. Every change
 * returns a new element: the recipe in the catalog and the element it came from are never touched.
 */
const MealLines = (function() {
    const MAX_GRAMS = 5000;
    const MAX_LINES = 40;

    // The lines a recipe element uses: its own copy, or the recipe's ingredients
    const linesOf = (element, recipe) => (Array.isArray(element.customLines)
        ? element.customLines.map(l => ({ ingredientId: l.ingredientId, grams: l.grams }))
        : (recipe?.ingredients || []).map(i => ({ ingredientId: i.ingredientId, grams: i.grams })));

    const sameLines = (a, b) => a.length === b.length && a.every((l, k) => l.ingredientId === b[k].ingredientId && Number(l.grams) === Number(b[k].grams));

    // The element with these lines. Lines equal to the recipe's go back to "no own lines" (no copy is kept)
    function withLines(element, lines, recipe) {
        const copy = lines.map(l => ({ ingredientId: l.ingredientId, grams: Number(l.grams) }));
        const own = linesOf({ customLines: null }, recipe);
        return { ...element, customLines: sameLines(copy, own) ? null : copy };
    }

    const checkGrams = (grams) => {
        const n = typeof grams === 'number' ? grams : (typeof grams === 'string' && grams.trim() !== '' ? Number(grams) : NaN);
        return Number.isFinite(n) && n > 0 && n <= MAX_GRAMS;
    };

    // Adds a line at the end. Refuses past the limit (the server refuses it too)
    function addLine(element, recipe, ingredientId, grams) {
        const lines = linesOf(element, recipe);
        if (lines.length >= MAX_LINES) throw new Error(`Una comida lleva como máximo ${MAX_LINES} ingredientes`);
        return withLines(element, [...lines, { ingredientId, grams }], recipe);
    }

    const removeLine = (element, recipe, index) => withLines(element, linesOf(element, recipe).filter((_, k) => k !== index), recipe);
    const changeLine = (element, recipe, index, grams) => withLines(element,
        linesOf(element, recipe).map((l, k) => (k === index ? { ...l, grams } : l)), recipe);
    // Another recipe in this element's place (R98-01): its own ingredients, the catalog's
    const replaceRecipe = (element, recipeId) => ({ ...element, kind: 'recipe', recipeId, ingredientId: null, grams: null, customLines: null });
    // Back to the recipe's own ingredients
    const restore = (element) => ({ ...element, customLines: null });

    return { MAX_GRAMS, MAX_LINES, linesOf, withLines, checkGrams, addLine, removeLine, changeLine, replaceRecipe, restore };
})();
