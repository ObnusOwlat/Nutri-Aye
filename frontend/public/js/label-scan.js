/**
 * label-scan.js - Lectura de la foto de una etiqueta dentro del alta de alimentos.
 * La foto se reduce en el navegador (el canvas quita el EXIF: ubicación, equipo) y la
 * lee el servidor. Nada se guarda como alimento aquí: el formulario recibe un borrador
 * y la persona lo confirma.
 */
const LabelScan = (function() {
    const MAX_SIDE = 1600;       // px: enough to read the table, small enough to be cheap
    const JPEG_QUALITY = 0.85;

    // A data: URL, not a blob: one, because the page's CSP allows images from data: only
    function readAsDataUrl(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
            reader.readAsDataURL(file);
        });
    }

    // Re-encoding through a canvas keeps the photo small and drops its metadata
    async function shrink(file) {
        if (!file.type.startsWith('image/')) throw new Error('Elegí una foto de la etiqueta');
        const source = await readAsDataUrl(file);
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(img.width * scale));
                canvas.height = Math.max(1, Math.round(img.height * scale));
                canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
                resolve({ photo: dataUrl.split(',')[1], mediaType: 'image/jpeg' });
            };
            img.onerror = () => reject(new Error('No se pudo leer la imagen'));
            img.src = source;
        });
    }

    // One reading: onDraft gets the draft when the model answered; otherwise the
    // photo stays pendiente and the message says why
    async function read(root, handlers, call) {
        const status = root.querySelector('[data-label-status]');
        const buttons = root.querySelectorAll('button, [data-label-file]');
        buttons.forEach(el => { el.disabled = true; });
        status.textContent = 'Leyendo la etiqueta…';
        try {
            const { scan, draft, warnings } = await call();
            if (draft) {
                status.textContent = '';
                handlers.onDraft({ scanId: scan.id, draft, warnings });
            } else {
                status.textContent = `La foto quedó pendiente: ${scan.error || 'sin lectura'}`;
            }
        } catch (error) {
            status.textContent = error.message;
        } finally {
            buttons.forEach(el => { el.disabled = false; });
            await showPending(root, handlers);
        }
    }

    // Photos waiting from earlier attempts (no network, no key, daily cap): read on click, one at a time
    async function showPending(root, handlers) {
        const box = root.querySelector('[data-label-pending]');
        let pending = [];
        try {
            ({ pending } = await State.labelScans.pending());
        } catch (error) {
            box.innerHTML = '';
            return;
        }
        if (!pending.length) {
            box.innerHTML = '';
            return;
        }
        const oldest = pending[0];
        box.innerHTML = `
            <p class="text-muted">Hay ${pending.length} ${pending.length === 1 ? 'foto pendiente' : 'fotos pendientes'} de leer.</p>
            <button class="btn btn--secondary btn--sm" type="button" data-label-retry>Leer la más antigua</button>`;
        box.querySelector('[data-label-retry]').addEventListener('click', () => {
            read(root, handlers, () => State.labelScans.retry(oldest.id));
        });
    }

    // root: the element with [data-label-file], [data-label-status] and [data-label-pending]
    // handlers.onDraft({ scanId, draft, warnings }) is called with the draft to review
    function mount(root, handlers) {
        const input = root.querySelector('[data-label-file]');
        input.addEventListener('change', async () => {
            const file = input.files[0];
            input.value = '';
            if (!file) return;
            let photo;
            try {
                photo = await shrink(file);
            } catch (error) {
                root.querySelector('[data-label-status]').textContent = error.message;
                return;
            }
            read(root, handlers, () => State.labelScans.create(photo.photo, photo.mediaType));
        });
        showPending(root, handlers);
    }

    return { mount };
})();
