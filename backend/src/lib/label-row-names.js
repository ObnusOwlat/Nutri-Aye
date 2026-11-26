// Decide a qué nutriente corresponde el nombre de una fila leída por el OCR.
//
// El OCR deforma los nombres mucho más que los números: en la etiqueta del jugo
// del Valle leyó "S00b" por SODIO, "WITANNAA" por VITAMINA A y "GRASASTUTALS"
// por GRASAS TOTALES. Por eso la comparación no puede ser exacta ni por
// distancia de edición simple: se usa subsecuencia común, que tolera bien las
// letras de más y de menos que mete el reconocimiento.
//
// Regla de oro: ante la duda, no asignar. Un campo vacío lo completa la persona;
// un campo mal asignado entra a la base sin que nadie lo note.

// Confusiones habituales del OCR entre dígitos y letras.
const OCR_LETRAS = { '0': 'O', '1': 'I', '5': 'S', '8': 'B', '6': 'G', '4': 'A', '7': 'T' };

// Deja solo letras A-Z, sin tildes, con los dígitos convertidos a su letra parecida.
function normalizar(texto) {
    return String(texto ?? '')
        .normalize('NFD').replace(/\p{Diacritic}/gu, '')
        .toUpperCase()
        .replace(/[0-9]/g, (d) => OCR_LETRAS[d] ?? '')
        .replace(/[^A-Z]/g, '');
}

// Nombre tal como aparece impreso -> clave de la extracción.
// Varias formas por nutriente: las etiquetas paraguayas no son uniformes.
const NOMBRES = [
    ['VALORENERGETICO', 'energy_kcal'], ['ENERGIA', 'energy_kcal'], ['CALORIAS', 'energy_kcal'],
    ['PROTEINAS', 'protein'], ['PROTEINA', 'protein'],
    ['CARBOHIDRATOS', 'carbs'], ['HIDRATOSDECARBONO', 'carbs'], ['CARBOHIDRATOSTOTALES', 'carbs'],
    ['AZUCARESTOTALES', 'sugars'], ['DELOSCUALESAZUCARESTOTALES', 'sugars'],
    ['AZUCARES', 'sugars'], ['DELOSCUALESAZUCARES', 'sugars'],
    ['GRASASTOTALES', 'fat'], ['GRASATOTAL', 'fat'], ['LIPIDOS', 'fat'],
    ['GRASASSATURADAS', 'saturated_fat'], ['ACIDOSGRASOSSATURADOS', 'saturated_fat'],
    ['GRASASTRANS', 'trans_fat'], ['ACIDOSGRASOSTRANS', 'trans_fat'],
    ['FIBRAALIMENTARIA', 'fiber'], ['FIBRADIETETICA', 'fiber'], ['FIBRA', 'fiber'],
    ['SODIO', 'sodium'], ['COLESTEROL', 'cholesterol'],
    ['VITAMINAA', 'vitamin_a'], ['VITAMINAC', 'vitamin_c'], ['VITAMINAD', 'vitamin_d'],
    ['VITAMINAE', 'vitamin_e'], ['VITAMINAK', 'vitamin_k'],
    ['VITAMINAB1', 'vitamin_b1'], ['TIAMINA', 'vitamin_b1'],
    ['VITAMINAB2', 'vitamin_b2'], ['RIBOFLAVINA', 'vitamin_b2'],
    ['VITAMINAB3', 'vitamin_b3'], ['NIACINA', 'vitamin_b3'],
    ['VITAMINAB5', 'vitamin_b5'], ['ACIDOPANTOTENICO', 'vitamin_b5'],
    ['VITAMINAB6', 'vitamin_b6'], ['PIRIDOXINA', 'vitamin_b6'],
    ['VITAMINAB9', 'vitamin_b9'], ['ACIDOFOLICO', 'vitamin_b9'], ['FOLATO', 'vitamin_b9'],
    ['VITAMINAB12', 'vitamin_b12'], ['CIANOCOBALAMINA', 'vitamin_b12'],
    ['CALCIO', 'calcium'], ['HIERRO', 'iron'], ['MAGNESIO', 'magnesium'],
    ['FOSFORO', 'phosphorus'], ['POTASIO', 'potassium'], ['SELENIO', 'selenium'],
    ['ZINC', 'zinc'], ['CINC', 'zinc'], ['MANGANESO', 'manganese'], ['COBRE', 'copper']
].map(([nombre, key]) => ({ nombre, key }));

// Largo de la subsecuencia común más larga entre dos textos.
function subsecuencia(a, b) {
    const previa = new Array(b.length + 1).fill(0);
    for (let i = 1; i <= a.length; i++) {
        let diagonal = 0;
        for (let j = 1; j <= b.length; j++) {
            const anterior = previa[j];
            previa[j] = a[i - 1] === b[j - 1] ? diagonal + 1 : Math.max(previa[j], previa[j - 1]);
            diagonal = anterior;
        }
    }
    return previa[b.length];
}

// 1 = idénticos. Penaliza tanto lo que falta como lo que sobra.
function parecido(a, b) {
    if (!a.length || !b.length) return 0;
    return (2 * subsecuencia(a, b)) / (a.length + b.length);
}

const MINIMO = 0.62;   // por debajo, no se arriesga una asignación
const VENTAJA = 0.06;  // el mejor tiene que superar al segundo por este margen

/**
 * @param {string} texto nombre de la fila tal como lo leyó el OCR
 * @returns {{ key: string, score: number } | null} null = no se pudo identificar
 */
function matchRowKey(texto) {
    const buscado = normalizar(texto);
    if (buscado.length < 4) return null;

    let mejor = null;
    let segundo = 0;
    for (const { nombre, key } of NOMBRES) {
        const score = parecido(buscado, nombre);
        if (!mejor || score > mejor.score) {
            segundo = mejor ? mejor.score : segundo;
            mejor = { key, score };
        } else if (score > segundo && key !== mejor.key) {
            segundo = score;
        }
    }

    if (!mejor || mejor.score < MINIMO) return null;
    // Dos nutrientes distintos con parecido casi igual: no hay forma de elegir.
    if (mejor.score - segundo < VENTAJA && segundo >= MINIMO) return null;
    return mejor;
}

module.exports = { matchRowKey, normalizar, parecido, MINIMO };
