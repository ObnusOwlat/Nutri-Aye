/**
 * state/nutrition.js - Nutrition totals of recipes, days and weeks. The sums are in meal-totals.js (pure); this file
 * only feeds them the copy's foods and recipes, and keeps the names the screens already use.
 */

Object.assign(State, (function() {
    const foodOf = (id) => State.getIngredient(id);
    const recipeOf = (id) => State.getRecipe(id);
    const getEmptyNutritionObject = () => MealTotals.empty();

    // A recipe is the sum of its ingredient lines (grams of each food)
    const calculateRecipeNutrition = (recipe) => {
        const lines = (recipe?.ingredients || []).map(ri => ({ kind: 'food', ingredientId: ri.ingredientId, grams: ri.grams }));
        return MealTotals.totalOf(lines, { food: foodOf, recipe: recipeOf });
    };

    // Nutrition for a single meal (recipe ID)
    const calculateMealNutrition = (recipeId) => {
        if (!recipeId) return getEmptyNutritionObject();
        const recipe = recipeOf(recipeId);
        return recipe ? calculateRecipeNutrition(recipe) : getEmptyNutritionObject();
    };

    // Daily nutrition from a day object { breakfast, lunch, snack, dinner }
    const calculateDayNutrition = (dayMeals) => {
        const ids = State.VALID_MEAL_TYPES.map(mealType => dayMeals?.[mealType]).filter(Boolean);
        return ids.reduce((totals, id) => {
            const meal = calculateMealNutrition(id);
            for (const key of MealTotals.NUTRIENTS) totals[key] += meal[key];
            return totals;
        }, getEmptyNutritionObject());
    };

    // Weekly nutrition from a weekPlan object
    const calculateWeekNutrition = (weekPlan) => {
        const totals = getEmptyNutritionObject();
        for (const day of State.DAYS) {
            if (!weekPlan?.[day]) continue;
            const dayNutrition = calculateDayNutrition(weekPlan[day]);
            for (const key of MealTotals.NUTRIENTS) totals[key] += dayNutrition[key];
        }
        return totals;
    };

    return { getEmptyNutritionObject, calculateRecipeNutrition, calculateMealNutrition, calculateDayNutrition, calculateWeekNutrition };
})());
