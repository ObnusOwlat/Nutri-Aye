/**
 * ingredient-form.js - Add/edit modal of the consultorio's own foods (values
 * per 100 g) and their deactivation. Catalog foods are read-only: they are
 * copied with "Duplicar y editar" (ingredient-detail.js). A new food can start
 * from a photo of its label (label-scan.js) or from a barcode in OpenFoodFacts
 * (barcode-scan.js); nothing is saved until confirmed.
 */

const IngredientForm = (function() {
    // [API key, unit, indented] by section; names come from the server labels
    const SECTIONS = [
        ['Energía y macronutrientes', [
            ['kcalPer100g', 'kcal'], ['proteinPer100g', 'g'], ['carbsPer100g', 'g'], ['sugarPer100g', 'g', true],
            ['fiberPer100g', 'g', true], ['fatPer100g', 'g'], ['saturatedFatPer100g', 'g', true],
            ['polyunsaturatedFatPer100g', 'g', true], ['monounsaturatedFatPer100g', 'g', true],
            ['cholesterolPer100g', 'mg'], ['sodiumPer100g', 'mg']
        ]],
        ['Vitaminas', [
            ['vitaminAPer100g', 'µg'], ['vitaminB1Per100g', 'mg'], ['vitaminB2Per100g', 'mg'], ['vitaminB3Per100g', 'mg'],
            ['vitaminB5Per100g', 'mg'], ['vitaminB6Per100g', 'mg'], ['vitaminB9Per100g', 'µg'], ['vitaminB12Per100g', 'µg'],
            ['vitaminCPer100g', 'mg'], ['vitaminDPer100g', 'µg'], ['vitaminEPer100g', 'mg'], ['vitaminKPer100g', 'µg']
        ]],
        ['Minerales', [
            ['calciumPer100g', 'mg'], ['ironPer100g', 'mg'], ['magnesiumPer100g', 'mg'], ['phosphorusPer100g', 'mg'],
            ['potassiumPer100g', 'mg'], ['zincPer100g', 'mg'], ['seleniumPer100g', 'µg'], ['copperPer100g', 'mg'], ['manganesePer100g', 'mg']
        ]]
    ];
    const FIELDS = SECTIONS.flatMap(([, fields]) => fields.map(([key]) => key));
    const nutrientName = (key) => UI.label('nutrient', key.replace(/Per100g$/, ''));
    const inputId = (key) => `ingredient-${key}`;

    // Where the food being created comes from: { scanId } (label photo), { barcode } (OpenFoodFacts) or null
    let origin = null;

    function open(ingredient = null) {
        origin = null;
        UI.openModal({
            title: ingredient ? 'Editar alimento' : 'Agregar alimento',
            content: formHtml(ingredient || {}),
            confirmText: ingredient ? 'Guardar' : 'Agregar',
            onConfirm: () => save(ingredient?.id),
            size: 'large'
        });
        bindForm(!ingredient);
    }

    const showAdd = () => open(null);
    function showEdit(id) {
        const ingredient = State.getIngredient(id);
        if (ingredient) open(ingredient);
    }

    const hiddenUnlessMl = (ingredient) => (ingredient.servingUnit === 'mL' ? '' : 'style="display:none"');
    const scanHtml = () => `
        <div class="label-scan">
            <div class="label-scan__actions">
                <label class="btn btn--secondary btn--sm">Leer etiqueta
                    <input type="file" accept="image/*" capture="environment" data-label-file hidden></label>
                <span class="text-muted">Foto de la tabla nutricional. Revisá lo marcado antes de guardar.</span>
            </div>
            <div class="text-muted" data-label-status></div>
            <div data-label-pending></div>
        </div>
        <div class="label-scan">
            <div class="label-scan__actions">
                <input type="text" class="form-input" inputmode="numeric" maxlength="14" placeholder="Código de barras"
                       aria-label="Código de barras" data-barcode-input>
                <button type="button" class="btn btn--secondary btn--sm" data-barcode-search>Buscar en OpenFoodFacts</button>
            </div>
            <div class="text-muted" data-barcode-status></div>
        </div>`;

    function formHtml(ingredient) {
        const field = ([key, unit, indented]) => `
            <div class="nutrition-panel__row ${indented ? 'nutrition-panel__row--sub' : ''}">
                <label for="${inputId(key)}">${UI.escapeHtml(nutrientName(key))}</label>
                <input type="number" id="${inputId(key)}" class="nutrition-input" min="0" step="0.01" placeholder="0"
                       value="${UI.escapeHtml(ingredient[key] ?? '')}">
                <span>${unit}</span>
            </div>`;
        return `
            <div id="ingredient-form-body">
                ${ingredient.id ? '' : scanHtml()}
                <div class="form-group">
                    <label class="form-label" for="ingredient-name">Nombre *</label>
                    <input type="text" id="ingredient-name" class="form-input" value="${UI.escapeHtml(ingredient.name || '')}"
                           placeholder="ej.: Chipa casera" autocomplete="off">
                </div>
                <div class="form-group">
                    <label class="form-label" for="ingredient-category">Categoría</label>
                    <select id="ingredient-category" class="form-select">
                        ${State.INGREDIENT_CATEGORIES.map(cat => `<option value="${cat}" ${ingredient.category === cat ? 'selected' : ''}>${UI.label('ingredientCategory', cat)}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label" for="ingredient-brand">Marca</label>
                    <input type="text" id="ingredient-brand" class="form-input" value="${UI.escapeHtml(ingredient.brand || '')}"
                           placeholder="ej.: del Valle" autocomplete="off">
                </div>
                <div class="form-group">
                    <label class="form-label" for="ingredient-servingAmount">Porción declarada en la etiqueta</label>
                    <div class="label-scan__serving">
                        <input type="number" id="ingredient-servingAmount" class="form-input" min="0" step="0.1"
                               value="${UI.escapeHtml(ingredient.servingAmount ?? '')}">
                        <select id="ingredient-servingUnit" class="form-select">
                            <option value="">—</option>
                            <option value="g" ${ingredient.servingUnit === 'g' ? 'selected' : ''}>g</option>
                            <option value="mL" ${ingredient.servingUnit === 'mL' ? 'selected' : ''}>mL</option>
                        </select>
                    </div>
                </div>
                <div class="form-group" data-density-row ${hiddenUnlessMl(ingredient)}>
                    <label class="form-label" for="ingredient-densityGPerMl">Densidad (g/mL)</label>
                    <input type="number" id="ingredient-densityGPerMl" class="form-input" min="0" step="0.01" placeholder="1,00"
                           value="${UI.escapeHtml(ingredient.densityGPerMl ?? '')}">
                    <span class="text-muted">Jugos ~1,05 · leche ~1,03 · aceite 0,92. Sin dato se usa 1,00.</span>
                </div>
                <div class="form-group">
                    <label class="form-label" for="ingredient-ingredientsText">Ingredientes</label>
                    <textarea id="ingredient-ingredientsText" class="form-input" rows="2">${UI.escapeHtml(ingredient.ingredientsText || '')}</textarea>
                </div>
                <div id="label-warnings" class="label-warnings" hidden></div>
                <div class="nutrition-panel">
                    <div class="nutrition-panel__header">
                        <span class="nutrition-panel__title">Información nutricional</span>
                        <span class="nutrition-panel__serving">por 100 g</span>
                    </div>
                    ${SECTIONS.map(([title, fields]) => `
                        <div class="nutrition-panel__section">
                            <div class="nutrition-panel__label">${title}</div>
                            ${fields.map(field).join('')}
                        </div>`).join('')}
                </div>
            </div>`;
    }

    function bindForm(isNew) {
        document.getElementById('ingredient-servingUnit').addEventListener('change', toggleDensity);
        document.getElementById('ingredient-densityGPerMl').addEventListener('change', rescanDensity);
        if (!isNew) return;
        const root = document.getElementById('ingredient-form-body');
        LabelScan.mount(root, { onDraft: applyDraft });
        BarcodeScan.mount(root, { onDraft: applyDraft });
    }

    const valueOf = (id) => document.getElementById(id)?.value.trim() ?? '';
    const numberOf = (id) => {
        const n = parseFloat(document.getElementById(id)?.value);
        return Number.isFinite(n) ? n : null;
    };
    const setValue = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.value = value ?? '';
    };

    function toggleDensity() {
        const row = document.querySelector('[data-density-row]');
        const isMl = valueOf('ingredient-servingUnit') === 'mL';
        if (row) row.style.display = isMl ? '' : 'none';
    }

    // Draft from a label photo or a barcode: fills the data (what the person typed in the name stays if the draft has none)
    function applyDraft({ scanId = null, barcode = null, draft, warnings }) {
        origin = scanId ? { scanId } : barcode ? { barcode } : null;
        if (draft.name) setValue('ingredient-name', draft.name);
        if (draft.brand) setValue('ingredient-brand', draft.brand);
        if (draft.servingAmount != null) setValue('ingredient-servingAmount', draft.servingAmount);
        if (draft.servingUnit) setValue('ingredient-servingUnit', draft.servingUnit);
        if (draft.densityGPerMl != null) setValue('ingredient-densityGPerMl', draft.densityGPerMl);
        if (draft.ingredientsText) setValue('ingredient-ingredientsText', draft.ingredientsText);
        toggleDensity();
        applyNutrients(draft, warnings);
    }

    // Nutrient inputs from a draft (also after changing the density); marks what needs review
    function applyNutrients(draft, warnings) {
        for (const key of FIELDS) setValue(inputId(key), draft.nutrients[key]);
        for (const field of draft.traces || []) {
            const el = document.getElementById(inputId(`${field}Per100g`));
            if (el) el.placeholder = 'traza';
        }
        showWarnings(warnings);
    }

    // The save waits for a review when a warning blocks it, and always for barcode data (community-made)
    function showWarnings(warnings) {
        document.querySelectorAll('.field--warning').forEach(el => {
            el.classList.remove('field--warning');
            el.removeAttribute('title');
        });
        const box = document.getElementById('label-warnings');
        if (!box) return;
        box.hidden = !warnings.length;
        if (!warnings.length) {
            box.innerHTML = '';
            return;
        }
        const needsAck = origin?.barcode != null || warnings.some(w => w.level === 'bloqueo');
        box.innerHTML = `
            <ul>${warnings.map(w => `<li class="label-warnings__${w.level}">${UI.escapeHtml(w.message)}</li>`).join('')}</ul>
            ${needsAck ? '<label class="label-warnings__ack"><input type="checkbox" id="label-reviewed"> Revisé los campos marcados</label>' : ''}`;
        for (const w of warnings) {
            const el = document.getElementById(inputId(`${w.field}Per100g`)) || document.getElementById(inputId(w.field));
            if (el) {
                el.classList.add('field--warning');
                el.title = w.message;
            }
        }
    }

    // Density changed for a liquid from a label photo: the nutrients per 100 g are recomputed on the server
    async function rescanDensity() {
        if (!origin?.scanId) return;
        try {
            const { draft, warnings } = await State.labelScans.draft(origin.scanId, numberOf('ingredient-densityGPerMl'));
            applyNutrients(draft, warnings);
        } catch (error) {
            UI.toastError(error.message);
        }
    }

    async function save(existingId) {
        const name = valueOf('ingredient-name');
        if (!name) {
            UI.toastError('Escribí el nombre del alimento');
            return false;
        }
        const ack = document.getElementById('label-reviewed');
        if (ack && !ack.checked) {
            UI.toastError('Revisá los campos marcados antes de guardar');
            return false;
        }
        const servingUnit = valueOf('ingredient-servingUnit') || null;
        const data = {
            name,
            category: document.getElementById('ingredient-category')?.value,
            unit: 'gram',
            brand: valueOf('ingredient-brand') || null,
            servingAmount: numberOf('ingredient-servingAmount'),
            servingUnit,
            densityGPerMl: servingUnit === 'mL' ? (numberOf('ingredient-densityGPerMl') ?? 1) : null,
            ingredientsText: valueOf('ingredient-ingredientsText') || null
        };
        if (origin && !existingId) {
            if (origin.scanId) data.source = 'label';
            if (origin.barcode) {
                data.source = 'openfoodfacts';
                data.barcode = origin.barcode;
            }
        }
        for (const key of FIELDS) data[key] = parseFloat(document.getElementById(inputId(key))?.value) || 0;

        if (existingId) {
            await State.updateIngredient(existingId, data);
            UI.toastSuccess('Alimento actualizado');
        } else {
            const food = await State.addIngredient(data);
            if (origin?.scanId) await State.labelScans.apply(origin.scanId, food.id);
            origin = null;
            UI.toastSuccess('Alimento agregado');
        }
        return true;
    }

    function confirmDeactivate(id) {
        const ingredient = State.getIngredient(id);
        if (!ingredient) return;
        UI.confirmDanger(
            `¿Desactivar "${ingredient.name}"? Deja de aparecer en las búsquedas; las recetas que lo usan no cambian.`,
            async () => {
                await State.deleteIngredient(id);
                UI.toastSuccess('Alimento desactivado');
            }
        );
    }

    return { showAdd, showEdit, open, confirmDeactivate };
})();
