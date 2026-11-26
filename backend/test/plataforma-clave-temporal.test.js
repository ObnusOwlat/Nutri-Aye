// P07-01: after changing the temporary password, the platform goes back to the login without a reload.
// The change form lives in the login view; go('login') only redraws the shell (#platform-body) and
// returned without doing anything, so the old form stayed on screen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS = path.join(__dirname, '../../frontend/public/js');

function fakeElement() {
    const listeners = {};
    return {
        dataset: {}, listeners,
        addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
        querySelector: () => null, querySelectorAll: () => [], focus() {}
    };
}

test('al cambiar la clave temporal se vuelve al ingreso sin recargar', async () => {
    const root = fakeElement();
    let rootRenders = 0;
    Object.defineProperty(root, 'innerHTML', { get() { return this._html || ''; }, set(v) { this._html = v; rootRenders++; } });
    const loginForm = fakeElement();
    const calls = [];
    const formValues = { email: 'staff@ejemplo.com', password: 'temporal-1', newPassword: 'clave-nueva-1' };
    const context = vm.createContext({
        console,
        UI: { escapeHtml: (v) => String(v), toastSuccess() {}, toastError() {} },
        document: { getElementById: () => null, querySelectorAll: () => [] },
        FormData: class {
            constructor(form) { this.form = form; }
            get(k) { return formValues[k]; }
            *[Symbol.iterator]() { yield ['email', formValues.email]; yield ['password', formValues.password]; }
        },
        fetch: async (url, opts = {}) => {
            calls.push({ url, method: opts.method });
            const body = url.endsWith('/me') ? null : { success: true, data: url.endsWith('/login') ? { user: { name: 'Staff' }, mustChangePassword: true } : {} };
            return { ok: !url.endsWith('/me'), status: url.endsWith('/me') ? 401 : 200, json: async () => body || { success: false } };
        }
    });
    vm.runInContext(fs.readFileSync(path.join(JS, 'platform.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(JS, 'platform-login.js'), 'utf8'), context);

    const Platform = vm.runInContext('Platform', context);
    await Platform.mount(root); // sin sesión: muestra el ingreso
    const submit = root.listeners.submit[0];

    // Entra con la clave temporal: aparece el formulario de cambio
    await submit({ target: Object.assign(loginForm, { dataset: { form: 'login' } }), preventDefault() {} });
    // La clave temporal se cambia: el servidor responde 200 y el ingreso debe volver a dibujarse
    const rendersAntes = rootRenders;
    // el formulario de cambio reemplaza al de ingreso dentro de la misma vista
    await loginForm.onsubmit({ preventDefault() {} });

    assert.ok(rootRenders > rendersAntes, 'el ingreso debe volver a dibujarse (go("login") no hace nada hoy)');
    assert.equal(calls.filter(c => c.url.endsWith('/password')).length, 1);
});
