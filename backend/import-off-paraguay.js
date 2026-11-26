// Mete en el catálogo los productos paraguayos de Open Food Facts que extrajo
// tools/off-paraguay.js.
//
//     node import-off-paraguay.js [../foods-data/openfoodfacts-py.json]
//
// Se puede correr las veces que haga falta: cada producto se identifica por su
// código de barras, así que una segunda corrida actualiza en vez de duplicar, y
// respeta lo que la nutricionista haya corregido a mano (name_edited).
//
// Los datos son de Open Food Facts y están bajo ODbL. Entran marcados con su
// origen y su código, así que siempre se pueden separar del resto del catálogo.
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const { offToFood } = require('./src/lib/off-map');
const { NUTRIENT_FIELDS } = require('./src/nutrient-fields');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'db', 'database.sqlite');
const ORIGEN = 'openfoodfacts';

// Lo que no puede ser cierto bajo ninguna lectura: más materia que el total, o
// una densidad energética que ningún alimento alcanza.
const IMPOSIBLE = /suman .* en una porción|por cada 100 g|900 kcal/i;

// Open Food Facts ya normaliza las cantidades a gramos o mililitros, pero el
// número solo no dice cuál de los dos: 1000 puede ser un litro o un kilo. La
// unidad se saca del texto que acompaña ("1 vaso 200 ml", "1 l", "500 g").
function unidadDe(texto) {
    const t = String(texto ?? '').toLowerCase();
    if (/\b(ml|cc|l|lt|litro)\b/.test(t)) return 'mL';
    if (/\b(g|gr|kg|gramo)\b/.test(t)) return 'g';
    return null;
}

const numeroDe = (valor) => {
    const n = parseFloat(valor);
    return Number.isFinite(n) && n > 0 ? n : null;
};

// Las columnas del volcado vienen planas; off-map espera la forma de la API.
function comoProductoDeLaApi(fila) {
    const nutriments = {};
    for (const [columna, valor] of Object.entries(fila)) {
        if (columna.endsWith('_100g')) {
            const n = parseFloat(valor);
            if (Number.isFinite(n)) nutriments[columna] = n;
        }
    }
    return {
        product_name: fila.product_name,
        brands: fila.brands,
        ingredients_text: fila.ingredients_text,
        nutriments
    };
}

function main() {
    const archivo = process.argv[2] || path.join(__dirname, '..', 'foods-data', 'openfoodfacts-py.json');
    if (!fs.existsSync(archivo)) {
        throw new Error(`No está ${archivo}. Corré antes: node tools/off-paraguay.js`);
    }
    const datos = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    process.stdout.write(`${datos.license}\n`);
    process.stdout.write(`Extraído el ${datos.downloadedAt}: ${datos.count} productos de Paraguay.\n\n`);

    const db = new Database(DB_PATH);
    db.pragma('foreign_keys = ON');

    const columnas = NUTRIENT_FIELDS.map((f) => f.column);
    // Catálogo compartido: org_id nulo, como los de USDA. Nadie los edita desde
    // la app; quien quiera cambiar uno lo duplica.
    const insertar = db.prepare(`
        INSERT INTO ingredients (id, org_id, source, barcode, name, brand, ingredients_text,
            serving_amount, serving_unit, package_amount, package_unit,
            category_id, unit_id, available_py, created_at, updated_at, ${columnas.join(', ')})
        VALUES (@id, NULL, '${ORIGEN}', @barcode, @name, @brand, @ingredientsText,
            @servingAmount, @servingUnit, @packageAmount, @packageUnit,
            @category, 'gram', 1, @now, @now, ${columnas.map((c) => `@${c}`).join(', ')})
        ON CONFLICT(id) DO UPDATE SET
            name = CASE WHEN ingredients.name_edited = 1 THEN ingredients.name ELSE excluded.name END,
            brand = excluded.brand,
            ingredients_text = excluded.ingredients_text,
            serving_amount = excluded.serving_amount,
            serving_unit = excluded.serving_unit,
            package_amount = excluded.package_amount,
            package_unit = excluded.package_unit,
            updated_at = excluded.updated_at,
            ${columnas.map((c) => `${c} = excluded.${c}`).join(',\n            ')}
    `);
    const yaEsta = db.prepare('SELECT id FROM ingredients WHERE id = ?');

    // Los productos de góndola no tienen medidas caseras del USDA, así que el
    // desplegable del editor de recetas solo les ofrece "g". Se les arman dos
    // desde lo que dice el envase: "1 envase" y "1 porción". Se borran antes de
    // escribir para que reimportar no las duplique.
    const borrarPorciones = db.prepare('DELETE FROM ingredient_portions WHERE ingredient_id = ?');
    const ponerPorcion = db.prepare(`
        INSERT INTO ingredient_portions (ingredient_id, sequence, amount, unit, modifier, gram_weight)
        VALUES (@id, @sequence, 1, @unit, NULL, @gramos)
    `);

    const cuenta = { nuevos: 0, actualizados: 0, sinEnergia: 0, sinNombre: 0, imposibles: 0, conUnidad: 0 };
    const ahora = new Date().toISOString();

    const importar = db.transaction((productos) => {
        for (const fila of productos) {
            if (!fila.code) continue;
            if (!fila.product_name) { cuenta.sinNombre++; continue; }

            const { status, draft, warnings } = offToFood(comoProductoDeLaApi(fila), fila.code);
            if (status === 'incomplete') { cuenta.sinEnergia++; continue; }
            // Solo se descarta lo físicamente imposible. Los otros dos bloqueos
            // que levanta la validación no aplican a una importación masiva:
            // el desajuste kJ/kcal es sobre un campo que no guardamos (90 casos),
            // y que las calorías no cierren con los macros tiene explicaciones
            // legítimas como la fibra o los polialcoholes (57 casos). Tirarlos
            // perdía 147 productos buenos sin proteger nada.
            if (warnings.some((w) => w.level === 'bloqueo' && IMPOSIBLE.test(w.message))) {
                cuenta.imposibles++;
                continue;
            }

            const id = `off-${fila.code}`;
            // La porción ("1 vaso 200 ml") y el envase ("1 l") son dos cosas
            // distintas: la primera es la ración, la segunda lo que se compra.
            const porcion = numeroDe(fila.serving_quantity);
            const envase = numeroDe(fila.product_quantity);
            const parametros = { id, barcode: fila.code, name: draft.name, brand: draft.brand,
                ingredientsText: draft.ingredientsText, category: 'mixed', now: ahora,
                servingAmount: porcion, servingUnit: porcion ? unidadDe(fila.serving_size) : null,
                packageAmount: envase, packageUnit: envase ? unidadDe(fila.quantity) : null };
            for (const { column, key } of NUTRIENT_FIELDS) parametros[column] = draft.nutrients[key] ?? 0;

            if (yaEsta.get(id)) cuenta.actualizados++; else cuenta.nuevos++;
            insertar.run(parametros);

            // gram_weight es en gramos. Para un líquido sin densidad declarada
            // se asume 1,0, igual que hace la lectura de etiquetas.
            borrarPorciones.run(id);
            if (porcion) ponerPorcion.run({ id, sequence: 1, unit: 'porción', gramos: porcion });
            if (envase) ponerPorcion.run({ id, sequence: 2, unit: 'envase', gramos: envase });
            if (porcion || envase) cuenta.conUnidad++;
        }
    });

    importar(datos.products);

    const total = db.prepare('SELECT COUNT(*) AS n FROM ingredients').get().n;
    const deOff = db.prepare(`SELECT COUNT(*) AS n FROM ingredients WHERE source = '${ORIGEN}'`).get().n;
    db.close();

    process.stdout.write(`Nuevos: ${cuenta.nuevos} · actualizados: ${cuenta.actualizados}\n`);
    process.stdout.write(`Salteados: ${cuenta.sinEnergia} sin energía, ${cuenta.sinNombre} sin nombre, `
        + `${cuenta.imposibles} con valores imposibles\n`);
    process.stdout.write(`Con unidad propia (envase o porción): ${cuenta.conUnidad}\n`);
    process.stdout.write(`\nEn el catálogo: ${deOff} de Open Food Facts, ${total} alimentos en total.\n`);
}

main();
