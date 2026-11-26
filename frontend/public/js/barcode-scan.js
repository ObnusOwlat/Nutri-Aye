/**
 * barcode-scan.js - Código de barras dentro del alta de alimentos. Se tipea el código
 * y el servidor lo busca en OpenFoodFacts (gratis, sin clave). Nada se guarda aquí:
 * el formulario recibe un borrador que la persona revisa.
 */
const BarcodeScan = (function() {
    const NOT_IN_OFF = {
        not_found: 'OpenFoodFacts no tiene ese código. Cargá el alimento a mano.',
        unavailable: 'No se pudo consultar OpenFoodFacts (sin conexión o no responde). Cargá el alimento a mano.'
    };

    // root: the element with [data-barcode-input], [data-barcode-search] and [data-barcode-status]
    // handlers.onDraft({ barcode, draft, warnings }) gets the draft to review
    function mount(root, handlers) {
        const input = root.querySelector('[data-barcode-input]');
        const button = root.querySelector('[data-barcode-search]');
        const status = root.querySelector('[data-barcode-status]');

        async function search() {
            const code = input.value.trim();
            if (!/^\d{8,14}$/.test(code)) {
                status.textContent = 'El código tiene de 8 a 14 números.';
                return;
            }
            button.disabled = true;
            status.textContent = 'Buscando en OpenFoodFacts…';
            try {
                const { status: found, draft, warnings, existing } = await State.barcodes.lookup(code);
                const notes = [];
                if (existing) notes.push(`Ya lo tenés cargado como «${existing.name}».`);
                if (draft) {
                    notes.push(found === 'incomplete' ? 'Llegó sin energía: completala a mano.' : 'Revisá los datos antes de guardar.');
                    handlers.onDraft({ barcode: code, draft, warnings });
                } else {
                    notes.push(NOT_IN_OFF[found] || 'No se pudo leer el producto.');
                }
                status.textContent = notes.join(' ');
            } catch (error) {
                status.textContent = error.message;
            } finally {
                button.disabled = false;
            }
        }

        button.addEventListener('click', search);
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                search();
            }
        });
    }

    return { mount };
})();
