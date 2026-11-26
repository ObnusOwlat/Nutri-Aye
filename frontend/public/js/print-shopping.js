/**
 * print-shopping.js - "Lista de compras" of a week: every food of its recipes,
 * the grams added up for the whole week, grouped as in a market (Vaca, Hojas
 * verdes, Quesos… in the order of the subgroups; the category when a food has
 * none), with a box to tick. Alone or after the weekly plan.
 */

const PrintShopping = (function() {
    const esc = (v) => UI.escapeHtml(v ?? '');

    const amount = (g) => (g >= 1000 ? `${UI.formatDecimal(g / 1000, 1)} kg` : `${UI.formatNumber(Math.round(g))} g`);

    // The packs as the print writes them: "2 × 1 kg". The calculation is in ShoppingList (shared with the portal).
    const packs = (pack) => (pack ? ShoppingList.packText(pack, (n, d) => UI.formatDecimal(n, d)) : null);

    // [{ name, items: [{ name, grams, packs }] }] in market order, "Otros" last. items: the week's lists (3b-2c), or the week
    const weekItems = (week, items) => ShoppingList.weekItems({ items, week, days: State.DAYS, mealTypes: State.VALID_MEAL_TYPES });

    // values: the planner's own foods of the week (a food only the patient has), when the week came from the server
    function groups(week, items, values = {}) {
        const totals = ShoppingList.build({
            week, items: weekItems(week, items), recipes: State.getRecipes(),
            ingredients: [...State.getIngredients(), ...Object.values(values.foods || {})],
            days: State.DAYS, mealTypes: State.VALID_MEAL_TYPES
        });
        return ShoppingList.groupShopping(totals, State.labels).map(g => ({
            name: g.name,
            items: g.items.map(i => ({ name: i.name, brand: i.brand, grams: i.grams, packs: packs(i.pack) }))
        }));
    }

    function list(week, items, values) {
        return `<div class="pdoc-shopping">${groups(week, items, values).map(g => `
            <div class="pdoc-shopping__group">
                <h3>${esc(g.name)}</h3>
                <ul>${g.items.map(i => `<li><span class="pdoc-shopping__box" aria-hidden="true"></span>
                    <span class="pdoc-shopping__name">${i.brand ? `<strong>${esc(i.brand)}</strong> ` : ''}${esc(i.name)}</span><span class="pdoc-shopping__qty">${i.packs
                        ? `${esc(i.packs)} <small>(${amount(i.grams)})</small>`
                        : amount(i.grams)}</span></li>`).join('')}</ul>
            </div>`).join('')}</div>`;
    }

    const NOTE = '<p class="pdoc__muted pdoc-shopping__note">Cantidades para toda la semana, en crudo o como figura en cada receta. Donde el producto viene en envase, se indica cuántos comprar.</p>';

    // After the weekly plan; title: "Lista de compras" alone, or "… · Semana 2" in the cycle
    const section = (week, items, title = 'Lista de compras', values) =>
        `<section class="pdoc__section pdoc__section--break"><h2>${esc(title)}</h2>${NOTE}${list(week, items, values)}</section>`;

    // Document for PrintDialog. cycle (print-cycle.js): «Todas las semanas» gives one list per week
    function doc({ week, items, patient, cycle = null }) {
        return {
            id: 'shopping',
            label: 'Lista de compras',
            options: [],
            cycle: !!cycle,
            build: (opts) => {
                if (cycle && opts.scope === 'all') return PrintCycle.shoppingResult(cycle, patient);
                if (!PrintPlan.hasMeals(week, items)) throw new Error(patient ? 'La semana del paciente no tiene comidas guardadas' : 'La semana no tiene comidas');
                return {
                    title: Print.fileTitle('Lista de compras', patient),
                    html: Print.page({ title: 'Lista de compras', subtitle: 'Para la semana del plan alimentario', patient,
                        body: `<section class="pdoc__section">${NOTE}${list(week, items)}</section>` })
                };
            }
        };
    }

    return { doc, section, groups, list };
})();
