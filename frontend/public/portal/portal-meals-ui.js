// Patient portal, meals of the day: each planned meal gets "Seguí", "Salteé" or "Otra cosa"
// (with a short note). Tapping the mark again unmarks it. The recipe opens in place.
(function () {
    'use strict';

    const { el, toast, write, outboxKey } = window.PortalApi;

    const MEALS = {
        breakfast: 'Desayuno', morning_snack: 'Media mañana', lunch: 'Almuerzo',
        afternoon_snack: 'Merienda', snack: 'Colación', dinner: 'Cena'
    };
    const MARKS = [
        ['followed', '✓ Seguí'],
        ['skipped', '✕ Salteé'],
        ['other', '↺ Otra cosa']
    ];

    // Paints the marks of one meal and the note box (shown only for "otra cosa")
    function paint(card, meal, editable) {
        const status = meal.check?.status || null;
        for (const button of card.querySelectorAll('.meal-mark')) {
            button.setAttribute('aria-pressed', String(button.dataset.status === status));
            button.disabled = !editable;
        }
        const note = card.querySelector('.meal-note');
        note.hidden = status !== 'other';
        note.elements.note.value = meal.check?.note || '';
        note.elements.note.disabled = !editable;
        note.elements.save.disabled = !editable;
        card.querySelector('.tag-pending').hidden = !meal.pending;
    }

    // Saves a mark (status null unmarks). onChange repaints the day's progress.
    async function mark(meal, day, card, status, note, onChange) {
        for (const button of card.querySelectorAll('button')) button.disabled = true;
        try {
            const result = await write(outboxKey.meal(day.date, meal.mealType), '/portal-api/meal-checks',
                { date: day.date, mealType: meal.mealType, status, note: note || null });
            if (!result.superseded) {  // a newer mark on this meal paints it
                meal.check = status ? { status, note: status === 'other' ? note || null : null } : null;
                meal.pending = result.pending;
            }
        } catch (err) {
            toast(err.message);
        } finally {
            paint(card, meal, day.canTick);
            onChange();
        }
    }

    function recipeDetails(recipe) {
        return el('details', { class: 'recipe' },
            el('summary', { text: 'Ver receta' }),
            recipe.kcal != null ? el('p', { class: 'muted', text: `${recipe.kcal} kcal` }) : null,
            recipe.ingredients.length
                ? el('ul', { class: 'ingredients' },
                    ...recipe.ingredients.map(i => el('li', { text: `${i.measure || `${i.grams} g`} · ${i.name}` })))
                : null,
            recipe.instructions ? el('p', { class: 'pre-line', text: recipe.instructions }) : null
        );
    }

    // A food shows its measure and name; a recipe its name (its steps open below, in "Ver receta")
    function itemName(item) {
        return item.kind === 'food'
            ? el('p', { class: 'food', text: `${item.measure || `${item.grams} g`} · ${item.name}` })
            : el('h3', { text: item.name });
    }

    // One meal card: every element of the meal (recipes and foods). day.canTick decides whether the marks are tappable;
    // onChange runs after each save.
    function renderMeal(meal, day, onChange) {
        const items = meal.items || [];
        const card = el('article', { class: 'card meal' });
        const marks = el('div', { class: 'meal-marks', role: 'group', 'aria-label': `Marcar ${MEALS[meal.mealType] || meal.mealType}` },
            ...MARKS.map(([status, label]) => el('button', {
                type: 'button', class: 'meal-mark', 'data-status': status, 'aria-pressed': 'false',
                text: label,
                onClick: () => mark(meal, day, card, meal.check?.status === status ? null : status,
                    status === 'other' ? meal.check?.note : null, onChange)
            }))
        );
        const note = el('form', { class: 'meal-note', hidden: true, onSubmit: (e) => {
            e.preventDefault();
            mark(meal, day, card, 'other', note.elements.note.value.trim(), onChange);
        } },
            el('label', { class: 'small' },
                el('span', { text: '¿Qué comiste?' }),
                el('input', { type: 'text', name: 'note', maxlength: 140, placeholder: 'Opcional, en una línea' })
            ),
            el('button', { type: 'submit', name: 'save', class: 'btn', text: 'Guardar' })
        );
        card.append(
            el('p', { class: 'meal-type', text: MEALS[meal.mealType] || meal.mealType }),
            el('p', { class: 'tag-pending', hidden: !meal.pending, text: 'Pendiente de enviar' }),
            ...items.map(itemName),
            marks,
            note,
            ...items.filter(i => i.kind === 'recipe').map(recipeDetails)
        );
        paint(card, meal, day.canTick);
        return card;
    }

    window.PortalMeals = { renderMeal };
})();
