// Patient portal, shopping list of a week: the planner's meals of the patient, their recipes and foods,
// grouped as the printed list groups them (ShoppingList: the same code the print runs). Only what the list
// shows leaves the server: no notes, no nutrition, no ids the patient could use elsewhere.
const crypto = require('crypto');
const recipes = require('./recipes');
const ingredients = require('./ingredients');
const { LABELS } = require('../labels');
const { MEAL_TYPES, DAYS } = require('../constants');
const ShoppingList = require('../../../frontend/public/js/shopping-list');

// The planned foods as the list needs them (shared catalog foods included)
const FOOD_FIELDS = ['id', 'name', 'subgroup', 'category', 'packageAmount', 'packageUnit', 'brand'];

// The week's elements: the planner's lists (3b-2c: loose foods and several recipes per meal) when it has them,
// otherwise its one recipe per meal
function elementsOf(planner) {
    if (planner?.items?.length) return planner.items;
    return (planner?.meals || []).filter(m => m.recipeId)
        .map(m => ({ day: m.day, mealType: m.mealType, kind: 'recipe', recipeId: m.recipeId, customLines: null }));
}

function shoppingFor(session, planner, week) {
    const items = elementsOf(planner);
    const recipeIds = [...new Set(items.filter(i => i.kind !== 'food').map(i => i.recipeId))];
    const recipeList = recipeIds.map(id => recipes.getById({ orgId: session.orgId }, id)).filter(Boolean);
    const foodIds = [...new Set([
        ...recipeList.flatMap(r => r.ingredients.map(i => i.ingredientId)),
        ...items.filter(i => i.kind === 'food').map(i => i.ingredientId),
        ...items.flatMap(i => (i.customLines || []).map(l => l.ingredientId))
    ])];
    const foods = foodIds.map(id => ingredients.getById({ orgId: session.orgId }, id)).filter(Boolean)
        .map(f => Object.fromEntries(FOOD_FIELDS.map(k => [k, f[k] ?? null])));

    const totals = ShoppingList.build({ items, recipes: recipeList, ingredients: foods, days: DAYS, mealTypes: MEAL_TYPES });
    // Ticks are kept on the phone under a key that names this access and this week, never the patient's name
    const access = crypto.createHash('sha256').update(session.accessId).digest('hex').slice(0, 16);
    return {
        week,
        storageKey: `na:shop:${access}:${week}`,
        groups: ShoppingList.groupShopping(totals, LABELS).map(g => ({
            name: g.name,
            items: g.items.map(i => ({ name: i.name, brand: i.brand, grams: i.grams, pack: i.pack }))
        }))
    };
}

module.exports = { shoppingFor };
