// De los fragmentos sueltos que devuelve el OCR a la extracción que espera
// label-normalize. Función pura: no abre imágenes ni sale a la red, así que se
// puede probar con fixtures de texto.
//
// Es la parte que antes hacía el modelo de visión: el OCR solo dice "acá dice
// '22mg' y está en estas coordenadas"; decidir que esa fila es SODIO y que ese
// número es la cantidad y no el %VD es trabajo de este archivo.
const { matchRowKey } = require('./label-row-names');

// Unidades tal como las deforma el OCR -> unidad real. 'mig' salió de leer
// "1,1 mcg" en la etiqueta del jugo.
const UNIDADES = {
    kcal: 'kcal', kal: 'kcal', keal: 'kcal', cal: 'kcal',
    kj: 'kJ', ki: 'kJ',
    g: 'g', q: 'g',
    mg: 'mg', rng: 'mg',
    mcg: 'mcg', mig: 'mcg', meg: 'mcg', mcq: 'mcg', ug: 'mcg', 'µg': 'mcg'
};

const centroY = (f) => f.box.y + f.box.height / 2;

// Agrupa los fragmentos en filas visuales. Las columnas de una misma fila no
// están alineadas al píxel: en la etiqueta real difieren hasta 4 px.
function enFilas(fragmentos) {
    const orden = [...fragmentos].sort((a, b) => centroY(a) - centroY(b));
    const filas = [];
    for (const f of orden) {
        const alto = f.box.height || 20;
        const ultima = filas[filas.length - 1];
        if (ultima && Math.abs(centroY(f) - ultima.y) <= alto * 0.7) {
            ultima.partes.push(f);
            ultima.y = (ultima.y * (ultima.partes.length - 1) + centroY(f)) / ultima.partes.length;
        } else {
            filas.push({ y: centroY(f), partes: [f] });
        }
    }
    for (const fila of filas) fila.partes.sort((a, b) => a.box.x - b.box.x);
    return filas;
}

// Saca los valores de un texto: '88kal 386kJ 5' -> dos con unidad y un %VD.
// '22g' -> uno. 'VITAMINAC' -> ninguno.
function valoresDe(texto) {
    const encontrados = [];
    const re = /(<\s*)?(\d+(?:[.,]\d+)?)\s*([a-zA-Zµ]{1,4})?/g;
    let m;
    while ((m = re.exec(String(texto ?? ''))) !== null) {
        const unidad = UNIDADES[String(m[3] ?? '').toLowerCase()] ?? null;
        // Una letra suelta que no es unidad conocida: parte del nombre, no un valor.
        if (m[3] && !unidad) continue;
        encontrados.push({ valor: (m[1] ? '<' : '') + m[2].replace('.', ','), unidad });
    }
    return encontrados;
}

// La parte de texto anterior al primer número: el nombre de la fila.
const nombreDe = (texto) => String(texto ?? '').split(/\d/)[0].trim();

// Reparte los valores de una fila en cantidad, %VD y columna por-100.
// Criterio: los que traen unidad son cantidades; un número pelado a la derecha
// de todo es el porcentaje de valor diario.
function repartir(valores) {
    const conUnidad = valores.filter((v) => v.unidad);
    const pelados = valores.filter((v) => !v.unidad);
    const energia = conUnidad.filter((v) => v.unidad === 'kcal' || v.unidad === 'kJ');

    return {
        energia,
        cantidad: conUnidad.find((v) => v.unidad !== 'kcal' && v.unidad !== 'kJ') ?? null,
        porcentaje: pelados.length ? pelados[pelados.length - 1].valor : null,
        segundaCantidad: conUnidad.filter((v) => v.unidad !== 'kcal' && v.unidad !== 'kJ')[1] ?? null
    };
}

// "Porcion 200 mL (UN ENVASE)" -> { amount: '200', unit: 'mL' }
//
// No se busca la palabra "porción": el OCR la leyó "Pac6n", y pedirle parecido
// a una palabra tan corta y tan rota da falsos negativos. Se busca la forma:
// un número pegado a mL o g, en una fila que no sea de nutrientes.
function leerPorcion(filas) {
    for (const fila of filas) {
        const texto = fila.partes.map((p) => p.text).join(' ');
        const m = texto.match(/(\d+(?:[.,]\d+)?)\s*(ml|gr|g)\b/i);
        if (!m) continue;
        // Si la fila ya es un nutriente, ese "g" es su cantidad, no la porción.
        const etiqueta = etiquetaDe(fila.partes[0]);
        if (matchRowKey(etiqueta)) continue;
        return { amount: m[1].replace('.', ','), unit: /ml/i.test(m[2]) ? 'mL' : 'g' };
    }
    return { amount: null, unit: null };
}

// El nombre de una fila. Si el primer fragmento no tiene ningún número con
// unidad, es todo nombre: el OCR escribe "S00b" por SODIO y recortar en el
// primer dígito dejaría solo "S", que no se puede identificar.
function etiquetaDe(primera) {
    const texto = String(primera?.text ?? '');
    return valoresDe(texto).length ? (nombreDe(texto) || texto) : texto;
}

// Arma las filas de nutrientes. Una fila aporta algo solo si se la pudo
// identificar y tiene al menos un número: si no, se descarta en silencio.
function leerFilas(filas) {
    const salida = [];
    for (const fila of filas) {
        const partes = fila.partes;
        const etiqueta = etiquetaDe(partes[0]);
        const match = matchRowKey(etiqueta);

        const valores = partes.flatMap((p) => valoresDe(p.text));
        if (!valores.length) continue;
        const { energia, cantidad, porcentaje, segundaCantidad } = repartir(valores);

        // La energía se reconoce por la unidad, no por el nombre: el OCR
        // deforma "VALOR ENERGÉTICO" mucho más que "kcal".
        if (energia.length) {
            const kcal = energia.find((v) => v.unidad === 'kcal');
            const kj = energia.find((v) => v.unidad === 'kJ');
            if (kcal) salida.push(crear('energy_kcal', etiqueta, kcal.valor, 'kcal', porcentaje, null));
            if (kj) salida.push(crear('energy_kj', etiqueta, kj.valor, 'kJ', null, null));
            continue;
        }

        if (!match || !cantidad) continue;
        salida.push(crear(match.key, etiqueta, cantidad.valor, cantidad.unidad, porcentaje,
            segundaCantidad ? segundaCantidad.valor : null));
    }
    return salida;
}

const crear = (key, label, perServing, unit, dailyValuePct, per100) =>
    ({ key, label, perServing, unit, dailyValuePct, per100 });

// Del frente del envase: nombre del producto y marca. Se toman los fragmentos
// más grandes, que son los del nombre comercial.
function leerProducto(fragmentos) {
    const vacio = { name: null, brand: null, ingredientsText: null };
    if (!fragmentos || !fragmentos.length) return vacio;

    // La marca es lo que está impreso en grande. En el envase del jugo, "Valle"
    // mide 96 px y "del" 55, mientras todo lo demás ronda los 35: esa diferencia
    // es la señal. Si no hay un texto claramente dominante, no se arriesga nada.
    const altos = fragmentos.map((f) => f.box.height).sort((a, b) => a - b);
    const mediana = altos[Math.floor(altos.length / 2)];
    const mayor = altos[altos.length - 1];
    if (mayor < mediana * 1.4) return vacio;

    const marca = fragmentos
        .filter((f) => f.box.height >= mayor * 0.5 && /[A-Za-zÁÉÍÓÚÑáéíóúñ]{2}/.test(f.text))
        .sort((a, b) => (a.box.y - b.box.y) || (a.box.x - b.box.x))
        .map((f) => f.text.trim())
        .join(' ');

    // El nombre del producto no se adivina: en el frente conviven el sabor, el
    // contenido neto y las leyendas legales, todos del mismo tamaño. Lo escribe
    // la persona, que tiene el envase en la mano.
    return { name: null, brand: marca || null, ingredientsText: null };
}

/**
 * @param {{text:string, box:{x,y,width,height}, confidence?:number}[]} tabla
 *        fragmentos de la foto de la tabla nutricional
 * @param {object[]} [frente] fragmentos de la foto del frente, si la hay
 * @returns extracción con la forma que espera label-normalize
 */
function parseLabelText(tabla, frente = []) {
    const filas = enFilas(tabla || []);
    return {
        product: leerProducto(frente),
        serving: leerPorcion(filas),
        rows: leerFilas(filas)
    };
}

module.exports = { parseLabelText, enFilas, valoresDe, leerPorcion, UNIDADES };
