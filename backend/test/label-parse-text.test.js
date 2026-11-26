// Armado de la tabla nutricional desde lo que devuelve el OCR.
//
// Los fragmentos de abajo NO son inventados: son la salida real del motor sobre
// la foto del néctar del Valle 200 mL que está en etiquetas-prueba. Incluyen sus
// errores de lectura, que es justamente lo que hay que sostener: "S00b" por
// SODIO, "11mig" por "1,1 mcg", y la fila de carbohidratos ilegible.
const { test } = require('node:test');
const assert = require('node:assert');
const { parseLabelText } = require('../src/lib/label-parse-text');
const { matchRowKey } = require('../src/lib/label-row-names');
const { normalizeExtraction } = require('../src/lib/label-normalize');

const TABLA = [
    
{ text: "etn pak", box: { x: 151, y: 1, width: 85, height: 36 } },
    { text: "OBUTF", box: { x: 147, y: 33, width: 89, height: 31 } },
    { text: "6", box: { x: 219, y: 25, width: 28, height: 24 } },
    { text: "NGRAAUA PUEAY UGODENANZAAZOCAR,", box: { x: 55, y: 187, width: 315, height: 35 } },
    { text: "DNETIPOLISILOXANO.", box: { x: 137, y: 291, width: 156, height: 29 } },
    { text: "INFORMACIÓNL RUTRICIONAL", box: { x: 120, y: 332, width: 193, height: 31 } },
    { text: "Pac6n200mL(UR ERNVAS)", box: { x: 80, y: 368, width: 217, height: 29 } },
    { text: "Cantdad VD", box: { x: 232, y: 405, width: 125, height: 29 } },
    { text: "VRNERCno", box: { x: 79, y: 436, width: 101, height: 25 } },
    { text: "88kal 386kJ 5", box: { x: 215, y: 439, width: 128, height: 24 } },
    { text: "08:00A16", box: { x: 79, y: 465, width: 89, height: 29 } },
    { text: "20", box: { x: 237, y: 468, width: 45, height: 31 } },
    { text: "7", box: { x: 317, y: 471, width: 23, height: 24 } },
    { text: "ESCUNESAZUCANST01AES 22g", box: { x: 80, y: 500, width: 199, height: 29 } },
    { text: "S00b", box: { x: 79, y: 532, width: 49, height: 25 } },
    { text: "22mg", box: { x: 237, y: 533, width: 48, height: 29 } },
    { text: "1", box: { x: 319, y: 535, width: 20, height: 23 } },
    { text: "GRASASTUTALS", box: { x: 79, y: 565, width: 88, height: 25 } },
    { text: "0g", box: { x: 241, y: 563, width: 40, height: 35 } },
    { text: "0", box: { x: 315, y: 564, width: 29, height: 29 } },
    { text: "WITANNAA", box: { x: 79, y: 597, width: 71, height: 25 } },
    { text: "200mcg", box: { x: 232, y: 599, width: 59, height: 25 } },
    { text: "33", box: { x: 311, y: 595, width: 35, height: 31 } },
    { text: "VITANINAC", box: { x: 79, y: 627, width: 71, height: 29 } },
    { text: "45mg", box: { x: 236, y: 629, width: 49, height: 29 } },
    { text: "100", box: { x: 309, y: 627, width: 37, height: 29 } },
    { text: "VITANAD", box: { x: 79, y: 661, width: 71, height: 25 } },
    { text: "11mig", box: { x: 235, y: 660, width: 53, height: 29 } },
    { text: "2", box: { x: 311, y: 659, width: 36, height: 29 } },
    { text: "Ho zapota cantidades signiicativas de Protenas, Grcas", box: { x: 80, y: 689, width: 275, height: 23 } },
    { text: "Seturdas, Grasas Trans, Fibra Alimentari", box: { x: 80, y: 708, width: 204, height: 24 } },
    { text: "Un PROoucro DE @ gColl", box: { x: 29, y: 1231, width: 267, height: 36 } },
    { text: "OMPANY", box: { x: 296, y: 1239, width: 65, height: 23 } }
];

const FRENTE = [
    
{ text: "CALORIAS", box: { x: 57, y: 68, width: 83, height: 35 } },
    { text: "88", box: { x: 84, y: 100, width: 29, height: 23 } },
    { text: "养", box: { x: 116, y: 112, width: 20, height: 19 } },
    { text: "%VD", box: { x: 81, y: 124, width: 51, height: 24 } },
    { text: "del", box: { x: 133, y: 384, width: 103, height: 55 } },
    { text: "Valle", box: { x: 73, y: 423, width: 275, height: 96 } },
    { text: "Manzana", box: { x: 137, y: 576, width: 153, height: 36 } },
    { text: "NECTARDEMANZANA", box: { x: 272, y: 1169, width: 197, height: 35 } },
    { text: "CONT. NETO:", box: { x: 17, y: 1207, width: 143, height: 37 } },
    { text: "FORTIFICADO CON", box: { x: 307, y: 1195, width: 169, height: 35 } },
    { text: "200 mL", box: { x: 16, y: 1236, width: 97, height: 37 } },
    { text: "INDUSTRIA PARAGUAVA", box: { x: 271, y: 1245, width: 213, height: 31 } },
    { text: "VITAMINAS A,CY D.", box: { x: 295, y: 1223, width: 183, height: 31 } }
];

const extraer = () => parseLabelText(TABLA, FRENTE);

test('lee la porción declarada aunque el OCR rompa la palabra "Porción"', () => {
    assert.deepEqual(extraer().serving, { amount: '200', unit: 'mL' });
});

test('identifica las filas que se pueden leer', () => {
    const keys = extraer().rows.map((r) => r.key);
    for (const esperada of ['energy_kcal', 'energy_kj', 'sugars', 'sodium', 'fat',
        'vitamin_a', 'vitamin_c', 'vitamin_d']) {
        assert.ok(keys.includes(esperada), `falta ${esperada} (están: ${keys.join(', ')})`);
    }
});

test('recupera el sodio, cuyo nombre el OCR leyó como "S00b"', () => {
    const fila = extraer().rows.find((r) => r.key === 'sodium');
    assert.equal(fila.perServing, '22');
    assert.equal(fila.unit, 'mg');
});

test('separa cantidad y %VD en la misma fila', () => {
    const vitA = extraer().rows.find((r) => r.key === 'vitamin_a');
    assert.equal(vitA.perServing, '200');
    assert.equal(vitA.unit, 'mcg');
    assert.equal(vitA.dailyValuePct, '33');
});

test('parte la fila de energía en kcal y kJ', () => {
    const rows = extraer().rows;
    assert.equal(rows.find((r) => r.key === 'energy_kcal').perServing, '88');
    assert.equal(rows.find((r) => r.key === 'energy_kj').perServing, '386');
});

test('descarta la fila que no se pudo identificar en vez de adivinar', () => {
    // "08:00A16" es CARBOHIDRATOS, ilegible. Preferimos el campo vacío.
    assert.equal(extraer().rows.find((r) => r.key === 'carbs'), undefined);
});

test('no inventa filas con el ruido del envase', () => {
    for (const basura of ['INFORMACIÓNL RUTRICIONAL', 'Cantdad VD', 'etn pak', 'OMPANY',
        'Ho zapota cantidades signiicativas de Protenas, Grcas']) {
        assert.equal(matchRowKey(basura), null, `${basura} no debería mapear a un nutriente`);
    }
});

test('toma la marca solo cuando hay un texto claramente dominante', () => {
    assert.equal(extraer().product.brand, 'del Valle');
    // Sin la foto del frente no hay de dónde sacarla: queda vacía, no inventada.
    assert.equal(parseLabelText(TABLA).product.brand, null);
});

test('el nombre del producto no se adivina', () => {
    assert.equal(extraer().product.name, null);
});

test('convertido a por-100 g da la mitad, porque la porción es de 200', () => {
    const { draft } = normalizeExtraction(extraer());
    assert.equal(draft.nutrients.kcalPer100g, 44);
    assert.equal(draft.nutrients.sodiumPer100g, 11);
    assert.equal(draft.servingGrams, 200);
});

test('lo que el OCR leyó mal queda bloqueado, no entra en silencio', () => {
    const { warnings } = normalizeExtraction(extraer());
    const bloqueos = warnings.filter((w) => w.level === 'bloqueo');
    // 386 kJ contra los 368 que dan 88 kcal.
    assert.ok(bloqueos.some((w) => w.field === 'kcal'), 'falta el bloqueo de energía');
    // "11mig" por "1,1 mcg": 11 mcg de vitamina D son 220 % del valor diario.
    assert.ok(bloqueos.some((w) => w.field === 'vitaminD'), 'falta el bloqueo de vitamina D');
});
