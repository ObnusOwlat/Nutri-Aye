// Lee la etiqueta de un alimento con OCR local. Reemplaza al modelo de visión
// por API: la app vuelve a funcionar entera dentro de la computadora, sin clave,
// sin internet y sin costo por foto.
//
// Acá solo pasa la imagen por el motor; interpretar los fragmentos y armar la
// tabla es trabajo de label-parse-text, que se prueba por separado.
const { parseLabelText } = require('./label-parse-text');

const TIMEOUT_MS = 60000;

// El motor se carga la primera vez que se usa: pesa y tarda, y no tiene sentido
// pagar ese arranque en una instalación donde nadie lea etiquetas.
let motor = null;
let inyectado = null;

function cargar() {
    if (!motor) {
        // eslint-disable-next-line global-require
        const { ocr } = require('ppu-paddle-ocr');
        motor = async (buffer) => {
            const salida = await ocr(buffer.buffer.slice(
                buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
            return (salida?.lines ?? []).flat()
                .map((l) => ({ text: l.text, box: l.box, confidence: l.confidence }));
        };
    }
    return motor;
}

// En label-vision esto preguntaba si había clave de API. Ahora pregunta si el
// motor se puede cargar: en una instalación mal empaquetada podría faltar.
function isConfigured() {
    if (inyectado) return true;
    try {
        cargar();
        return true;
    } catch {
        return false;
    }
}

function conTiempoLimite(promesa, ms) {
    let reloj;
    const limite = new Promise((_, rechazar) => {
        reloj = setTimeout(() => rechazar(new Error('el OCR tardó demasiado')), ms);
    });
    return Promise.race([promesa, limite]).finally(() => clearTimeout(reloj));
}

/**
 * Mismo contrato que tenía label-vision.extractLabel.
 * @param {{ imageB64: string, mediaType: string }} foto
 * @returns extracción para label-normalize
 */
async function extractLabel({ imageB64, mediaType }) {
    // En los tests se reemplaza la lectura entera: así las pruebas de la ruta
    // hablan de la ruta, y lo que el OCR entiende de verdad se prueba aparte.
    if (inyectado) return inyectado({ imageB64, mediaType });

    const leer = cargar();
    const buffer = Buffer.from(imageB64, 'base64');
    if (!buffer.length) throw new Error('la foto llegó vacía');

    const fragmentos = await conTiempoLimite(leer(buffer), TIMEOUT_MS);
    if (!fragmentos.length) {
        throw new Error('no se encontró texto en la foto. Probá con más luz o más cerca de la tabla');
    }

    const extraccion = parseLabelText(fragmentos);
    if (!extraccion.rows.length) {
        throw new Error('se leyó texto pero no se reconoció ninguna fila de la tabla nutricional');
    }
    return extraccion;
}

// Para los tests: reemplaza la lectura completa por una función que devuelve
// directamente la extracción, sin abrir imágenes ni cargar los modelos.
function setEngineForTests(fake) {
    inyectado = fake;
}

module.exports = { extractLabel, isConfigured, setEngineForTests, TIMEOUT_MS };
