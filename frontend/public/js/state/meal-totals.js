/**
 * meal-totals.js - Totals of a meal, as a pure function (no state, no screen). A meal is a list of elements: a recipe
 * (its own nutrition, or its custom lines when the patient changed its foods) or a food with grams.
 * The lookups are passed in: recipe(id) -> { nutrition }, food(id) -> the food's values per 100 g.
 * Choline is not in the contract: no food or server value ever carried it (O-04).
 */
const MealTotals = (function() {
    // Total key (as recipes report it) -> the food's value per 100 g
    const PER_100G = {
        calories: 'kcalPer100g', protein: 'proteinPer100g', carbs: 'carbsPer100g', fat: 'fatPer100g',
        saturatedFat: 'saturatedFatPer100g', polyunsaturatedFat: 'polyunsaturatedFatPer100g', monounsaturatedFat: 'monounsaturatedFatPer100g',
        fiber: 'fiberPer100g', sugar: 'sugarPer100g', cholesterol: 'cholesterolPer100g', sodium: 'sodiumPer100g',
        vitaminA: 'vitaminAPer100g', vitaminB1: 'vitaminB1Per100g', vitaminB2: 'vitaminB2Per100g', vitaminB3: 'vitaminB3Per100g',
        vitaminB5: 'vitaminB5Per100g', vitaminB6: 'vitaminB6Per100g', vitaminB9: 'vitaminB9Per100g', vitaminB12: 'vitaminB12Per100g',
        vitaminC: 'vitaminCPer100g', vitaminD: 'vitaminDPer100g', vitaminE: 'vitaminEPer100g', vitaminK: 'vitaminKPer100g',
        calcium: 'calciumPer100g', iron: 'ironPer100g', magnesium: 'magnesiumPer100g', phosphorus: 'phosphorusPer100g',
        potassium: 'potassiumPer100g', zinc: 'zincPer100g', selenium: 'seleniumPer100g', manganese: 'manganesePer100g', copper: 'copperPer100g'
    };
    const NUTRIENTS = Object.keys(PER_100G);

    const empty = () => Object.fromEntries(NUTRIENTS.map(k => [k, 0]));
    const add = (total, values, factor) => {
        for (const k of NUTRIENTS) total[k] += ((values?.[k]) || 0) * factor;
        return total;
    };
    // A food's values for a number of grams
    const ofFood = (food, grams) => {
        const per = Object.fromEntries(NUTRIENTS.map(k => [k, food?.[PER_100G[k]] || 0]));
        return add(empty(), per, (Number(grams) || 0) / 100);
    };

    // One element's totals. A recipe with custom lines adds those lines instead of its own nutrition.
    function ofElement(el, lookups) {
        if (el.kind === 'food') return ofFood(lookups.food(el.ingredientId), el.grams);
        if (Array.isArray(el.customLines)) {
            return el.customLines.reduce((t, line) => add(t, ofFood(lookups.food(line.ingredientId), line.grams), 1), empty());
        }
        return add(empty(), lookups.recipe(el.recipeId)?.nutrition, 1);
    }

    const totalOf = (elements, lookups) => (elements || []).reduce((t, el) => add(t, ofElement(el, lookups), 1), empty());

    // What the grid shows of a meal: its first element, how many more, and the meal's kcal
    function summary(elements, lookups, nameOf) {
        const list = elements || [];
        return { first: list[0] ? nameOf(list[0]) : '', more: Math.max(0, list.length - 1), kcal: Math.round(totalOf(list, lookups).calories) };
    }

    return { NUTRIENTS, empty, totalOf, summary };
})();
