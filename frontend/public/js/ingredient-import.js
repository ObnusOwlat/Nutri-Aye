/** ingredient-import.js - Elegir archivo, revisar filas y confirmar la importación de alimentos. */
(function() {
    function readFile(kind) {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = `.${kind}`;
        input.onchange = (event) => {
            const file = event.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = ({ target }) => {
                try {
                    const parsed = kind === 'csv'
                        ? IngredientImportData.parseCSV(target.result)
                        : IngredientImportData.parseJSON(target.result);
                    showPreview(parsed);
                } catch (error) {
                    UI.toastError(`Error al leer el ${kind.toUpperCase()}: ${error.message}`);
                }
            };
            reader.onerror = () => UI.toastError('Error al leer el archivo');
            reader.readAsText(file);
        };
        input.click();
    }

    const macroText = (ingredient) => [
        ['proteinPer100g', 'Proteínas'], ['carbsPer100g', 'Carbohidratos'], ['fatPer100g', 'Grasas']
    ].filter(([key]) => ingredient[key] != null)
        .map(([key, label]) => `${label}: ${UI.escapeHtml(ingredient[key])} g`).join(' · ');

    function previewHtml({ ingredients, errors }) {
        const shown = ingredients.slice(0, 8);
        const valid = ingredients.length
            ? `Se importarán ${UI.plural(ingredients.length, 'alimento')}.`
            : 'No hay alimentos válidos para importar.';
        const omitted = errors.length ? `Se omitirán ${UI.plural(errors.length, 'fila inválida', 'filas inválidas')}.` : '';
        return `<p>${valid} ${omitted}</p>
            <p class="text-muted">Calorías y nutrientes por 100 g. Revisá los valores antes de confirmar.</p>
            <div style="max-height: 240px; overflow-y: auto;">
                ${shown.map(i => `<div style="padding: 8px 0; border-bottom: 1px solid var(--color-border);">
                    <strong>${UI.escapeHtml(i.name)}</strong> · ${UI.escapeHtml(i.kcalPer100g)} kcal
                    ${macroText(i) ? `<div class="text-muted">${macroText(i)}</div>` : ''}
                </div>`).join('')}
                ${ingredients.length > shown.length ? `<p>Y ${ingredients.length - shown.length} más.</p>` : ''}
            </div>
            ${errors.length ? `<details open><summary>Filas que no se importarán (${errors.length})</summary>
                <ul>${errors.slice(0, 8).map(e => `<li>Fila ${e.row}: ${UI.escapeHtml(e.name)} — ${UI.escapeHtml(e.error)}</li>`).join('')}</ul>
                ${errors.length > 8 ? `<p>Y ${errors.length - 8} filas inválidas más.</p>` : ''}
            </details>` : ''}`;
    }

    function showPreview(result) {
        if (!result.ingredients.length && !result.errors.length) {
            UI.toastWarning('El archivo no tiene alimentos para importar');
            return;
        }
        const content = document.createElement('div');
        content.innerHTML = previewHtml(result);
        UI.openModal({
            title: 'Importar alimentos', content, size: 'medium',
            confirmText: 'Importar válidos', cancelText: result.ingredients.length ? 'Cancelar' : 'Cerrar',
            hideConfirm: !result.ingredients.length,
            onConfirm: async () => {
                if (!result.ingredients.length) return false;
                const saved = await State.importIngredients(result.ingredients);
                if (saved.imported.length) UI.toastSuccess(`Importados: ${UI.plural(saved.imported.length, 'alimento')}`);
                if (saved.errors.length) UI.toastWarning(`Omitidos: ${UI.plural(saved.errors.length, 'alimento')}. Revisá los datos del archivo.`);
            }
        });
    }

    function exportCSV() {
        const ingredients = State.getIngredients();
        if (!ingredients.length) return UI.toastWarning('No hay alimentos para exportar');
        const csv = ['name,kcalPer100g,category', ...ingredients.map(i =>
            `"${i.name.replace(/"/g, '""')}",${i.kcalPer100g},${i.category}`)].join('\n');
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `ingredients_${CivilDate.today()}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        UI.toastSuccess('CSV exportado');
    }

    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('btn-import-json')?.addEventListener('click', () => readFile('json'));
        document.getElementById('btn-import-csv')?.addEventListener('click', () => readFile('csv'));
        document.getElementById('btn-export-csv')?.addEventListener('click', exportCSV);
    });
})();
