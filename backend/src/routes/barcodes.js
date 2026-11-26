// Barcode lookup in OpenFoodFacts: returns a draft for the food form. Nothing is saved
// here; the food is created by POST /api/ingredients after the nutricionista confirms it.
const express = require('express');
const off = require('../lib/off-client');
const { offToFood } = require('../lib/off-map');
const { NUTRIENT_FIELDS } = require('../nutrient-fields');
const cache = require('../repos/barcode-cache');
const ingredients = require('../repos/ingredients');
const { badRequest } = require('../lib/http');

const router = express.Router();

// Express 4 does not catch rejected promises: this passes errors to the error handler
const route = (handler) => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);

// Un alimento del catálogo ya tiene sus valores por 100 g en columnas, así que
// el borrador se arma directo, sin pasar por el mapeo de Open Food Facts.
function borradorDeCatalogo(food) {
    const nutrients = {};
    for (const { key } of NUTRIENT_FIELDS) {
        if (food[key] !== null && food[key] !== undefined) nutrients[key] = food[key];
    }
    const draft = {
        name: food.name, brand: food.brand ?? null, ingredientsText: food.ingredientsText ?? null,
        servingAmount: null, servingUnit: null, densityGPerMl: null,
        unit: 'gram', source: food.source, barcode: food.barcode,
        nutrients, traces: [], perServing: {}
    };
    // Los datos de Open Food Facts los carga cualquiera: el aviso viaja igual
    // que cuando se consultan en vivo, para que nadie los guarde sin mirarlos.
    const warnings = food.source === 'openfoodfacts'
        ? [{ field: 'name', level: 'revisar', message: 'Datos de Open Food Facts guardados en el catálogo: los carga cualquier persona. Revisar antes de guardar.' }]
        : [];
    return { draft, warnings };
}

// Cache first; OFF only when there is no fresh answer. An outage is not cached.
async function lookup(barcode) {
    const cached = cache.get(barcode);
    if (cached) return cached;
    const result = await off.fetchProduct(barcode);
    const status = result.found ? 'found' : 'not_found';
    cache.put(barcode, status, result.product ?? null);
    return { status, product: result.product ?? null };
}

router.get('/api/barcodes/:code', route(async (req, res) => {
    const barcode = req.params.code;
    if (!/^\d{8,14}$/.test(barcode)) throw badRequest('Código de barras inválido (8 a 14 dígitos)');

    // Already in the consultorio: say so before anything else
    const owned = ingredients.ownByBarcode(req.ctx, barcode);
    const existing = owned ? { id: owned.id, name: owned.name } : null;

    // En el catálogo local: se contesta sin salir a internet. Es lo que hace que
    // el código de barras siga funcionando con la conexión cortada.
    const local = ingredients.catalogByBarcode(barcode);
    if (local) {
        const { draft, warnings } = borradorDeCatalogo(local);
        return res.json({ success: true, data: { status: 'found', barcode, draft, warnings, existing } });
    }

    let answer;
    try {
        answer = await lookup(barcode);
    } catch (err) {
        if (!(err instanceof off.OffUnavailable)) throw err;
        return res.json({ success: true, data: { status: 'unavailable', barcode, draft: null, warnings: [], existing } });
    }
    if (answer.status === 'not_found') {
        return res.json({ success: true, data: { status: 'not_found', barcode, draft: null, warnings: [], existing } });
    }
    const { status, draft, warnings } = offToFood(answer.product, barcode);
    res.json({ success: true, data: { status, barcode, draft, warnings, existing } });
}));

module.exports = router;
