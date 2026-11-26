/**
 * audit-items.js - Which meal elements a change of a weekly planner or a patient plan added, removed or reordered,
 * for the history. Works on the snapshot's element rows (day, meal_type, kind, names, grams, custom_lines).
 * Counts repeats (two identical apples are two elements) and sees the order within each meal.
 */

const AuditItems = (function() {
    // What an element is, without its position: the same food twice has the same key
    const keyOf = (i) => [i.kind, i.recipe_id ?? '', i.ingredient_id ?? '', i.grams ?? '', i.custom_lines ?? ''].join('|');
    const slotOf = (i) => `${i.day}|${i.meal_type}`;

    // "Manzana 150 g", "Ensalada" or "Ensalada (ingredientes propios)"
    const textOf = (i) => {
        const name = i.kind === 'food'
            ? `${i.ingredient_name ?? 'alimento'}${i.grams != null ? ` ${i.grams} g` : ''}`
            : (i.recipe_name ?? 'receta');
        return i.custom_lines ? `${name} (ingredientes propios)` : name;
    };

    // Elements of each meal, in stored order
    function bySlot(list) {
        const slots = new Map();
        for (const i of list || []) {
            if (!slots.has(slotOf(i))) slots.set(slotOf(i), []);
            slots.get(slotOf(i)).push(i);
        }
        return slots;
    }

    // key -> { n, item }: how many of each element the meal has
    function counted(list) {
        const counts = new Map();
        for (const i of list) {
            const hit = counts.get(keyOf(i));
            counts.set(keyOf(i), { n: (hit?.n || 0) + 1, item: i });
        }
        return counts;
    }

    // [{ action: 'agregado' | 'quitado' | 'reordenado', day, mealType, text }], per meal: removed, added, reordered
    function diff(before, after) {
        const oldSlots = bySlot(before);
        const newSlots = bySlot(after);
        const changes = [];
        for (const slot of new Set([...oldSlots.keys(), ...newSlots.keys()])) {
            const b = oldSlots.get(slot) || [];
            const a = newSlots.get(slot) || [];
            const { day, meal_type: mealType } = (a[0] || b[0]);
            const cb = counted(b);
            const ca = counted(a);
            let touched = false;
            for (const [k, { n, item }] of cb) {
                for (let j = 0; j < n - (ca.get(k)?.n || 0); j++) { changes.push({ action: 'quitado', day, mealType, text: textOf(item) }); touched = true; }
            }
            for (const [k, { n, item }] of ca) {
                for (let j = 0; j < n - (cb.get(k)?.n || 0); j++) { changes.push({ action: 'agregado', day, mealType, text: textOf(item) }); touched = true; }
            }
            // The same elements in another order
            if (!touched && b.map(keyOf).join('\n') !== a.map(keyOf).join('\n')) {
                changes.push({ action: 'reordenado', day, mealType, text: 'orden de la comida' });
            }
        }
        return changes;
    }

    return { diff, textOf };
})();
