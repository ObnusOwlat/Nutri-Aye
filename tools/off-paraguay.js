// Saca de OpenFoodFacts los productos que se consiguen en Paraguay y escribe el
// archivo que después importa la app.
//
// Se corre a mano cada tanto, no es parte del servidor:
//     node tools/off-paraguay.js
//
// OpenFoodFacts no publica una exportación por país y su búsqueda está caída
// seguido, así que se lee el volcado completo (1,4 GB comprimido) filtrando al
// vuelo: nunca se guarda en disco, solo pasa por memoria línea por línea.
//
// Los datos resultantes son de Open Food Facts y están bajo ODbL: el archivo de
// salida lleva su atribución adentro, y tiene que viajar siempre con ella.
const https = require('https');
const zlib = require('zlib');
const readline = require('readline');
const fs = require('fs');
const path = require('path');

const VOLCADO = 'https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz';
const PAIS = 'en:paraguay';
const SALIDA = path.join(__dirname, '..', 'foods-data', 'openfoodfacts-py.json');

// Columnas que necesitamos. El resto del volcado (son más de 200) se descarta.
const COLUMNAS = [
    'code', 'product_name', 'brands', 'countries_tags', 'ingredients_text',
    'serving_size', 'serving_quantity', 'quantity', 'product_quantity', 'energy-kcal_100g', 'energy-kj_100g',
    'proteins_100g', 'carbohydrates_100g', 'sugars_100g', 'fat_100g',
    'saturated-fat_100g', 'trans-fat_100g', 'fiber_100g', 'sodium_100g',
    'salt_100g', 'cholesterol_100g', 'calcium_100g', 'iron_100g',
    'magnesium_100g', 'phosphorus_100g', 'potassium_100g', 'zinc_100g',
    'copper_100g', 'manganese_100g', 'selenium_100g',
    'vitamin-a_100g', 'vitamin-c_100g', 'vitamin-d_100g', 'vitamin-e_100g',
    'vitamin-k_100g', 'vitamin-b1_100g', 'vitamin-b2_100g', 'vitamin-pp_100g',
    'pantothenic-acid_100g', 'vitamin-b6_100g', 'vitamin-b9_100g', 'vitamin-b12_100g'
];

function bajar(url) {
    return new Promise((resolver, rechazar) => {
        https.get(url, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume();
                return resolver(bajar(res.headers.location));
            }
            if (res.statusCode !== 200) {
                res.resume();
                return rechazar(new Error(`el volcado respondió ${res.statusCode}`));
            }
            resolver(res);
        }).on('error', rechazar);
    });
}

async function main() {
    process.stdout.write('Bajando el volcado de OpenFoodFacts (1,4 GB)…\n');
    const respuesta = await bajar(VOLCADO);
    const total = Number(respuesta.headers['content-length'] || 0);
    let bajado = 0;
    respuesta.on('data', (trozo) => { bajado += trozo.length; });

    const lineas = readline.createInterface({
        input: respuesta.pipe(zlib.createGunzip()),
        crlfDelay: Infinity
    });

    let indice = null;
    let leidas = 0;
    const productos = [];
    const aviso = setInterval(() => {
        const pct = total ? ` (${((bajado / total) * 100).toFixed(0)} %)` : '';
        process.stdout.write(`\r  ${leidas.toLocaleString('es')} filas leídas${pct} · ${productos.length} de Paraguay`);
    }, 2000);

    for await (const linea of lineas) {
        const campos = linea.split('\t');
        if (!indice) {
            indice = Object.fromEntries(COLUMNAS
                .map((c) => [c, campos.indexOf(c)])
                .filter(([, i]) => i >= 0));
            const faltan = COLUMNAS.filter((c) => !(c in indice));
            if (faltan.length) process.stdout.write(`  aviso: el volcado no trae ${faltan.join(', ')}\n`);
            continue;
        }
        leidas++;
        if (!campos[indice.countries_tags]?.includes(PAIS)) continue;
        const fila = {};
        for (const [columna, i] of Object.entries(indice)) {
            const valor = campos[i];
            if (valor !== undefined && valor !== '') fila[columna] = valor;
        }
        productos.push(fila);
    }
    clearInterval(aviso);
    process.stdout.write('\n');

    const conEnergia = productos.filter((p) => p['energy-kcal_100g']).length;
    fs.mkdirSync(path.dirname(SALIDA), { recursive: true });
    fs.writeFileSync(SALIDA, JSON.stringify({
        source: 'Open Food Facts (https://world.openfoodfacts.org)',
        license: 'Open Database License (ODbL) 1.0 — © colaboradores de Open Food Facts',
        attribution: 'Contiene datos de Open Food Facts, disponibles bajo la Open Database License.',
        country: PAIS,
        downloadedAt: new Date().toISOString().slice(0, 10),
        count: productos.length,
        withEnergy: conEnergia,
        products: productos
    }, null, 1));

    const peso = (fs.statSync(SALIDA).size / 1024).toFixed(0);
    process.stdout.write(`\nListo: ${productos.length} productos de Paraguay, ${conEnergia} con energía por 100 g.\n`);
    process.stdout.write(`Escrito en ${SALIDA} (${peso} KB).\n`);
}

main().catch((e) => { process.stderr.write(`\nFalló: ${e.message}\n`); process.exit(1); });
