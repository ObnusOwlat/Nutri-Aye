/** ingredient-import-data.js - Lectura y validación de filas, sin DOM ni llamadas a la API. */
(function(root) {
    const numericText = /^\+?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i;

    function numberOf(value) {
        if (typeof value === 'string') {
            const text = value.trim();
            if (!numericText.test(text)) return null;
            value = Number(text.replace(',', '.'));
        }
        return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
    }

    // Una pasada: devuelve filas normalizadas y errores separados, sin convertir un dato inválido en cero.
    function partition(list) {
        if (!Array.isArray(list)) throw new Error('El JSON debe ser una lista de alimentos');
        const ingredients = [], errors = [];
        list.forEach((row, index) => {
            const name = typeof row?.name === 'string' ? row.name.trim() : '';
            let error = null;
            const ingredient = row && typeof row === 'object' && !Array.isArray(row) ? { ...row, name } : null;
            if (!ingredient) error = 'La fila debe ser un objeto con nombre y calorías';
            else if (!name || name.length > 200) error = 'El nombre debe tener entre 1 y 200 caracteres';
            else {
                const kcal = numberOf(row.kcalPer100g);
                if (kcal === null) error = 'Las calorías por 100 g deben ser un número válido, mayor o igual a cero';
                else ingredient.kcalPer100g = kcal;
                for (const key of Object.keys(row)) {
                    if (error || key === 'kcalPer100g' || !key.endsWith('Per100g')) continue;
                    if (row[key] == null || row[key] === '') { delete ingredient[key]; continue; }
                    const value = numberOf(row[key]);
                    if (value === null) error = `El dato ${key} debe ser un número válido, mayor o igual a cero`;
                    else ingredient[key] = value;
                }
            }
            if (error) errors.push({ row: index + 1, name: name || 'sin nombre', error });
            else ingredients.push(ingredient);
        });
        return { ingredients, errors };
    }

    function normalizeCategory(value) {
        const v = String(value || '').toLowerCase().trim();
        if (v.includes('protein') || v.includes('carne') || v.includes('meat')) return 'protein';
        if (v.includes('carb') || v.includes('bread') || v.includes('pasta')) return 'carbs';
        if (v.includes('fat') || v.includes('grasa') || v.includes('oil')) return 'fats';
        if (v.includes('veg') || v.includes('verdura') || v.includes('salad')) return 'vegetables';
        if (v.includes('fruit') || v.includes('fruta')) return 'fruits';
        if (['dairy', 'lácteo', 'lacteo', 'milk', 'leche', 'cheese', 'queso'].some(w => v.includes(w))) return 'dairy';
        return 'mixed';
    }

    // CSV con comillas escapadas, saltos dentro de campos y números de fila del archivo original.
    function csvRows(content) {
        const rows = [];
        let values = [], text = '', quoted = false, closed = false, line = 1, start = 1;
        const field = () => { values.push(text); text = ''; closed = false; };
        const row = () => {
            field();
            if (values.some(v => v.trim())) rows.push({ values, line: start });
            values = [];
        };
        for (let i = 0; i < content.length; i++) {
            const char = content[i], next = content[i + 1];
            if (quoted) {
                if (char === '"' && next === '"') { text += '"'; i++; }
                else if (char === '"') { quoted = false; closed = true; }
                else { text += char; if (char === '\n' || (char === '\r' && next !== '\n')) line++; }
            } else if (char === ',') field();
            else if (char === '\n' || char === '\r') {
                if (char === '\r' && next === '\n') i++;
                row(); line++; start = line;
            } else if (char === '"' && !text && !closed) quoted = true;
            else if (closed && /\s/.test(char)) continue;
            else if (closed || char === '"') throw new Error(`CSV: comillas inválidas en la fila ${line}`);
            else text += char;
        }
        if (quoted) throw new Error(`CSV: comillas sin cerrar en la fila ${start}`);
        if (text || values.length || closed) row();
        return rows;
    }

    function parseCSV(content) {
        const rows = csvRows(content.replace(/^\uFEFF/, ''));
        if (rows.length < 2) throw new Error('El CSV debe tener un encabezado y al menos una fila de datos');
        const headers = rows[0].values.map(h => h.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, ''));
        const name = headers.findIndex(h => h.includes('name') || h.includes('nombre'));
        const kcal = headers.findIndex(h => h.includes('kcal') || h.includes('calories') || h.includes('calorias'));
        const category = headers.findIndex(h => h.includes('category') || h.includes('categoria') || h.includes('type'));
        if (name < 0 || kcal < 0) throw new Error('El CSV debe tener las columnas "name" y "kcalPer100g"');
        const data = rows.slice(1);
        const result = partition(data.map(({ values }) => ({
            name: values[name], kcalPer100g: values[kcal], category: normalizeCategory(values[category])
        })));
        result.errors.forEach(error => { error.row = data[error.row - 1].line; });
        return result;
    }

    function parseJSON(content) {
        return partition(JSON.parse(content));
    }

    const api = { parseCSV, parseJSON, partition };
    root.IngredientImportData = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
