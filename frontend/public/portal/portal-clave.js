// Patient portal: password screens. Enter with email + password, ask for the email link ("Olvidé mi clave"),
// set the password from that link, and "Mi clave" for someone already inside. Text from the server goes in with textContent only.
// The link carries its token after "#clave=": it never travels to the server in the address and is cleared from the bar at once.
(function () {
    'use strict';

    const { api, el, toast } = window.PortalApi;
    const MIN = 10;

    const field = (id, label, attrs) => el('div', { class: 'clave-field' },
        el('label', { for: id, text: label }), el('input', { id, ...attrs }));
    const alertBox = () => el('p', { class: 'alert', role: 'alert', hidden: true });
    const say = (box, message) => { box.textContent = message; box.hidden = !message; };

    // Wraps a submit: disables the button while it works and shows the server's message in the alert
    function submitter(form, box, button, work) {
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            say(box, '');
            button.disabled = true;
            try { await work(); } catch (err) { say(box, err.message); } finally { button.disabled = false; }
        });
    }

    // Under the Google button: email + password. onChoose: the email is in several consultorios; onDone: signed in.
    function loginForm({ onChoose, onDone, onForgot }) {
        const box = alertBox();
        const button = el('button', { type: 'submit', class: 'btn btn-primary', text: 'Entrar con clave' });
        const email = field('clave-email', 'Correo', { type: 'email', autocomplete: 'username', inputmode: 'email', required: true });
        const pass = field('clave-pass', 'Clave', { type: 'password', autocomplete: 'current-password', required: true });
        // The email path is offered only when the server can send email; otherwise it would lead nowhere
        const forgot = el('button', { type: 'button', class: 'link-btn', text: 'Primera vez o olvidé mi clave', onClick: onForgot, hidden: true });
        const noMail = el('p', { class: 'muted small', text: 'Si olvidaste tu clave, entrá con Google o pedile ayuda a tu nutricionista.', hidden: true });
        api('/portal-api/auth/methods').then(m => { forgot.hidden = !m.mail; noMail.hidden = !!m.mail; }).catch(() => { forgot.hidden = false; });
        const form = el('form', { class: 'clave-form', novalidate: true }, email, pass, box, button, el('div', { class: 'clave-links' }, forgot), noMail);
        submitter(form, box, button, async () => {
            const data = await api('/portal-api/auth/password', {
                method: 'POST', body: JSON.stringify({ email: email.querySelector('input').value, password: pass.querySelector('input').value })
            });
            (data && data.choose ? onChoose : onDone)();
        });
        return el('div', {}, el('div', { class: 'clave-sep', text: 'o con tu correo y clave' }), form);
    }

    // Ask for the link. The answer is always the same, whether or not the email has access.
    function renderRequest(app, back) {
        const box = alertBox();
        const done = el('p', { class: 'clave-ok', role: 'status', hidden: true });
        const button = el('button', { type: 'submit', class: 'btn btn-primary', text: 'Enviarme el enlace' });
        const email = field('clave-req-email', 'Tu correo', { type: 'email', autocomplete: 'email', inputmode: 'email', required: true });
        const form = el('form', { class: 'clave-form', novalidate: true }, email, box, button);
        submitter(form, box, button, async () => {
            const data = await api('/portal-api/auth/password/request', { method: 'POST', body: JSON.stringify({ email: email.querySelector('input').value }) });
            done.textContent = data.message;
            done.hidden = false;
        });
        app.replaceChildren(el('section', { class: 'card login' },
            el('h1', { text: 'Crear o recuperar tu clave' }),
            el('p', { text: 'Escribí el correo con el que tu nutricionista te habilitó. Te mandamos un enlace para elegir tu clave.' }),
            form, done,
            el('div', { class: 'clave-links' }, el('button', { type: 'button', class: 'link-btn', text: 'Volver', onClick: back }))));
    }

    // From the email link: choose the password twice. The token leaves the address bar before anything else.
    function renderReset(app, token, back) {
        history.replaceState(null, '', '/portal/');
        const box = alertBox();
        const button = el('button', { type: 'submit', class: 'btn btn-primary', text: 'Guardar mi clave' });
        const one = field('clave-new', `Clave nueva (mínimo ${MIN} caracteres)`, { type: 'password', autocomplete: 'new-password', required: true, minlength: String(MIN) });
        const two = field('clave-new2', 'Repetí la clave', { type: 'password', autocomplete: 'new-password', required: true });
        const form = el('form', { class: 'clave-form', novalidate: true }, one, two, box, button);
        submitter(form, box, button, async () => {
            const a = one.querySelector('input').value;
            if (a !== two.querySelector('input').value) return say(box, 'Las dos claves no coinciden');
            await api('/portal-api/auth/password/reset', { method: 'POST', body: JSON.stringify({ token, password: a }) });
            toast('Listo. Ahora entrá con tu correo y tu clave.');
            back();
        });
        app.replaceChildren(el('section', { class: 'card login' },
            el('h1', { text: 'Elegí tu clave' }), el('p', { class: 'muted', text: 'Por seguridad cerramos tus sesiones abiertas: vas a entrar de nuevo con la clave nueva.' }), form));
    }

    // "Mi clave" inside the portal. Without a password yet: create it (needs a recent sign-in). With one: change it (needs the current).
    function renderMine(app, session, back, reenter) {
        const has = session.hasPassword;
        const box = alertBox();
        const button = el('button', { type: 'submit', class: 'btn btn-primary', text: has ? 'Cambiar mi clave' : 'Crear mi clave' });
        const current = has ? field('clave-cur', 'Clave actual', { type: 'password', autocomplete: 'current-password', required: true }) : null;
        const one = field('clave-new', `Clave nueva (mínimo ${MIN} caracteres)`, { type: 'password', autocomplete: 'new-password', required: true, minlength: String(MIN) });
        const two = field('clave-new2', 'Repetí la clave', { type: 'password', autocomplete: 'new-password', required: true });
        const form = el('form', { class: 'clave-form', novalidate: true }, current, one, two, box, button);
        submitter(form, box, button, async () => {
            const a = one.querySelector('input').value;
            if (a !== two.querySelector('input').value) return say(box, 'Las dos claves no coinciden');
            const body = { password: a };
            if (has) body.current = current.querySelector('input').value;
            try { await api('/portal-api/password', { method: 'PUT', body: JSON.stringify(body) }); } catch (err) {
                if (err.code === 'PORTAL_REAUTH') return reenter(err.message);
                throw err;
            }
            toast(has ? 'Cambiaste tu clave. Te avisamos por correo.' : 'Listo. Ya podés entrar también con tu correo y tu clave.');
            back();
        });
        app.replaceChildren(el('section', { class: 'card login' },
            el('h1', { text: 'Mi clave' }),
            el('p', { class: 'muted', text: has ? 'Para cambiarla escribí la actual. Si no la recordás, cerrá sesión y usá "Olvidé mi clave".' : 'Con una clave podés entrar sin Google. Te mandamos un aviso por correo cuando se crea o se cambia.' }),
            form, el('div', { class: 'clave-links' }, el('button', { type: 'button', class: 'link-btn', text: 'Volver', onClick: back }))));
    }

    window.PortalClave = { loginForm, renderRequest, renderReset, renderMine, tokenFromHash: () => (location.hash.match(/^#clave=([\w-]{20,200})$/) || [])[1] || null };
})();
