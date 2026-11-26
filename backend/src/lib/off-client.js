// The only file that calls OpenFoodFacts. It sends the barcode and nothing else:
// no patient, no consultorio. No key, no account.
const { OFF_API_URL, OFF_USER_AGENT } = require('../config');

const TIMEOUT_MS = 8000;
const FIELDS = 'code,product_name,brands,ingredients_text,nutriments';

let fetchImpl = (...args) => fetch(...args);

// Tests replace the network with a fake
function setFetchForTests(fake) {
    fetchImpl = fake;
}

// OFF unreachable, slow or answering something that is not JSON (its maintenance page)
class OffUnavailable extends Error {}

// { found: true, product } or { found: false }
async function fetchProduct(barcode) {
    let res;
    try {
        res = await fetchImpl(`${OFF_API_URL}/api/v2/product/${barcode}.json?fields=${FIELDS}`, {
            headers: { 'User-Agent': OFF_USER_AGENT, Accept: 'application/json' },
            signal: AbortSignal.timeout(TIMEOUT_MS)
        });
    } catch (err) {
        throw new OffUnavailable(err.message);
    }
    if (!res.ok) throw new OffUnavailable(`HTTP ${res.status}`);
    const json = await res.json().catch(() => null);
    if (!json) throw new OffUnavailable('respuesta que no es JSON');
    if (json.status !== 1) return { found: false };
    return { found: true, product: json.product };
}

module.exports = { fetchProduct, setFetchForTests, OffUnavailable };
