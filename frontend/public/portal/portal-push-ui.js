// Patient portal, reminders: a card at the bottom of "Progreso". The permission is asked only after a tap.
// Each phone keeps its own subscription; the server keeps the times and never the phone's data.
(function () {
    'use strict';

    const { api, el, toast, reportError } = window.PortalApi;
    const MEALS = {
        breakfast: 'Desayuno', morning_snack: 'Media mañana', lunch: 'Almuerzo',
        afternoon_snack: 'Merienda', snack: 'Colación', dinner: 'Cena'
    };

    // Feature detection: what this browser can do (iPhone only after "Agregar a inicio")
    function capabilities() {
        const standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
        const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
        return {
            push: 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
            ios, standalone
        };
    }

    // The public key comes in base64url; the browser wants bytes
    function keyBytes(base64url) {
        const padded = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=');
        return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
    }

    function sameBytes(buffer, bytes) {
        if (!buffer) return false;
        const a = new Uint8Array(buffer);
        return a.length === bytes.length && a.every((v, i) => v === bytes[i]);
    }

    async function registration() {
        return navigator.serviceWorker.register('sw.js', { scope: '/portal/' });
    }

    // Activates reminders on this phone: permission (after the tap), the service worker, the subscription,
    // and the subscription goes to the server. Returns true when the phone is subscribed.
    async function activate() {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') return false;
        const { publicKey } = await api('/portal-api/push/key');
        const reg = await registration();
        const wanted = keyBytes(publicKey);
        let sub = await reg.pushManager.getSubscription();
        // A subscription made with another key (the server's keys were rotated) cannot receive this server's reminders
        if (sub && !sameBytes(sub.options?.applicationServerKey, wanted)) {
            await sub.unsubscribe();
            sub = null;
        }
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });
        const json = sub.toJSON();
        await api('/portal-api/push/subscription', {
            method: 'PUT',
            body: JSON.stringify({ endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth }, userAgentHint: navigator.userAgent.slice(0, 80) })
        });
        return true;
    }

    // Turns reminders off on this phone: the browser's subscription and the server's row
    async function deactivate() {
        const reg = await navigator.serviceWorker.getRegistration('/portal/');
        const sub = reg && await reg.pushManager.getSubscription();
        if (sub) {
            await api('/portal-api/push/subscription', { method: 'DELETE', body: JSON.stringify({ endpoint: sub.endpoint }) });
            await sub.unsubscribe();
        }
    }

    // Times of the planned meals of today (the patient chooses one time for each meal on the plan)
    function timesForm(meals, saved) {
        const inputs = meals.map(m => {
            const input = el('input', { type: 'time', name: m.mealType, value: saved[m.mealType] || '', 'aria-label': `Hora del ${MEALS[m.mealType] || m.mealType}` });
            return el('label', { class: 'small' }, el('span', { text: MEALS[m.mealType] || m.mealType }), input);
        });
        const form = el('form', { class: 'reminder-times' }, ...inputs,
            el('button', { type: 'submit', class: 'btn btn-primary', text: 'Guardar horarios' }));
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const mealTimes = {};
            for (const input of form.querySelectorAll('input[type=time]')) if (input.value) mealTimes[input.name] = input.value;
            try {
                await api('/portal-api/reminders', { method: 'PUT', body: JSON.stringify({ enabled: true, mealTimes }) });
                toast('Horarios guardados');
            } catch (err) { reportError(err); }
        });
        return form;
    }

    // The card: what this browser can do, the activation, the times, and turning it off on this phone
    async function card() {
        const box = el('section', { class: 'card reminders', 'aria-labelledby': 'reminders-title' }, el('h2', { id: 'reminders-title', text: 'Recordatorios' }));
        const caps = capabilities();
        if (!caps.push) {
            box.append(el('p', { class: 'muted', text: caps.ios && !caps.standalone
                ? 'Para recibir recordatorios en el iPhone, tocá Compartir y después "Agregar a inicio". Luego abrí Nutri Aye desde ahí.'
                : 'Este navegador no permite recordatorios. Probá con Chrome o Safari.' }));
            return box;
        }
        let config;
        try { config = await api('/portal-api/reminders'); } catch (err) { reportError(err); return box; }
        let subscribed = false;
        try {
            const reg = await navigator.serviceWorker.getRegistration('/portal/');
            subscribed = !!(reg && await reg.pushManager.getSubscription());
        } catch { subscribed = false; }

        if (Notification.permission === 'denied') {
            box.append(el('p', { class: 'alert', role: 'alert', text: 'Los avisos están bloqueados para este sitio. Activalos desde la configuración del navegador y volvé a intentar.' }));
            return box;
        }
        if (!subscribed || !config.phones) {
            box.append(el('p', { class: 'muted', text: 'Te avisamos la hora de cada comida y el día de pesarte. El aviso es genérico: no dice qué comiste.' }));
            const button = el('button', { type: 'button', class: 'btn btn-primary', text: 'Activar recordatorios' });
            button.addEventListener('click', async () => {
                button.disabled = true;
                try {
                    if (await activate()) { toast('Recordatorios activados'); return window.PortalProgress.show(); }
                    toast('No activamos los avisos: el permiso no se concedió.');
                } catch (err) { reportError(err); }
                button.disabled = false;
            });
            box.append(button);
            return box;
        }

        box.append(el('p', { class: 'muted small', text: 'Este teléfono recibe avisos. Elegí la hora de cada comida del plan.' }));
        let meals = [];
        try { meals = (await api('/portal-api/today')).meals; } catch { meals = []; }
        if (meals.length) box.append(timesForm(meals, config.mealTimes));
        const off = el('button', { type: 'button', class: 'btn', text: 'Desactivar en este teléfono', onClick: async () => {
            try { await deactivate(); toast('Recordatorios desactivados en este teléfono'); window.PortalProgress.show(); } catch (err) { reportError(err); }
        } });
        box.append(off);
        return box;
    }

    window.PortalReminders = { card, capabilities, leavePhone: deactivate };
})();
