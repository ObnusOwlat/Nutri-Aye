const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isoFromDisplay, displayFromIso } = require('../../frontend/public/js/date-input');

const TODAY = '2026-11-02';

test('dd/mm/aaaa se guarda como ISO', () => {
    assert.deepEqual(isoFromDisplay('05/03/1990', TODAY), { iso: '1990-03-05', error: null });
    assert.deepEqual(isoFromDisplay(' 31/12/2000 ', TODAY), { iso: '2000-12-31', error: null });
});

test('vacío es válido y deja la fecha sin cargar', () => {
    assert.deepEqual(isoFromDisplay('', TODAY), { iso: null, error: null });
    assert.deepEqual(isoFromDisplay('   ', TODAY), { iso: null, error: null });
});

test('rechaza formato que no es dd/mm/aaaa', () => {
    for (const bad of ['1990-03-05', '5/3/1990', '05-03-1990', '05/03/90', 'ayer']) {
        assert.match(isoFromDisplay(bad, TODAY).error, /formato dd\/mm\/aaaa/, bad);
    }
});

test('rechaza fechas que no existen', () => {
    assert.match(isoFromDisplay('31/02/2000', TODAY).error, /no existe/);
    assert.match(isoFromDisplay('29/02/2001', TODAY).error, /no existe/);
    assert.match(isoFromDisplay('00/01/2000', TODAY).error, /no existe/);
    assert.match(isoFromDisplay('10/13/2000', TODAY).error, /no existe/);
});

test('acepta 29/02 en año bisiesto', () => {
    assert.equal(isoFromDisplay('29/02/2000', TODAY).iso, '2000-02-29');
});

test('rechaza años anteriores a 1900 y fechas futuras', () => {
    assert.match(isoFromDisplay('01/01/1899', TODAY).error, /año/);
    assert.match(isoFromDisplay('03/11/2026', TODAY).error, /futura/);
    assert.match(isoFromDisplay('02/11/2026', TODAY).iso, /2026-11-02/);
});

test('ISO vuelve a mostrarse como dd/mm/aaaa', () => {
    assert.equal(displayFromIso('1990-03-05'), '05/03/1990');
    assert.equal(displayFromIso('1990-03-05T00:00:00.000Z'), '05/03/1990');
    assert.equal(displayFromIso(null), '');
    assert.equal(displayFromIso(undefined), '');
});

test('ida y vuelta: lo que se muestra se vuelve a guardar igual', () => {
    const iso = '1984-07-19';
    assert.equal(isoFromDisplay(displayFromIso(iso), TODAY).iso, iso);
});

// Recorridos con teclas: cada tecla pasa por editAt igual que en el navegador.
const DateInput = require('../../frontend/public/js/date-input');

function press(state, key) {
    const { value, caret } = state;
    if (key === 'Backspace') {
        if (caret === 0) return state;
        const raw = value.slice(0, caret - 1) + value.slice(caret);
        return DateInput.editAt(raw, caret - 1, { inputType: 'deleteContentBackward' });
    }
    const raw = value.slice(0, caret) + key + value.slice(caret);
    return DateInput.editAt(raw, caret + 1, { inputType: 'insertText', data: key });
}
function keys(state, list) {
    return list.reduce((s, k) => press(s, k), state);
}

test('mes 03 -> 05: borrar la cifra y tipear 5', () => {
    const s = keys({ value: '12/03/1990', caret: 5 }, ['Backspace']);
    assert.deepEqual(s, { value: '12/0/1990', caret: 4 });
    assert.equal(keys(s, ['5']).value, '12/05/1990');
});

test('día 12 -> 15: borrar la cifra y tipear 5', () => {
    const s = keys({ value: '12/03/1990', caret: 2 }, ['Backspace']);
    assert.deepEqual(s, { value: '1/03/1990', caret: 1 });
    assert.equal(keys(s, ['5']).value, '15/03/1990');
});

test('borrar el mes entero y tipear 11', () => {
    const s = keys({ value: '12/03/1990', caret: 5 }, ['Backspace', 'Backspace']);
    assert.equal(s.value, '12//1990');
    assert.equal(keys(s, ['1', '1']).value, '12/11/1990');
});

test('backspace justo después de la barra: no se traba y se llega a la fecha pedida', () => {
    const s1 = keys({ value: '12/03/1990', caret: 3 }, ['Backspace']);
    assert.equal(s1.value, '12/03/1990');
    assert.equal(s1.caret, 2);
    const s2 = keys(s1, ['Backspace']);
    assert.equal(s2.value, '1/03/1990');
    assert.equal(keys(s2, ['5']).value, '15/03/1990');
});

test('tipear 1/3/1990 a mano da 01/03/1990', () => {
    const s = keys({ value: '', caret: 0 }, ['1', '/', '3', '/', '1', '9', '9', '0']);
    assert.equal(s.value, '01/03/1990');
});

test('tipear solo dígitos va poniendo la barra', () => {
    assert.equal(keys({ value: '', caret: 0 }, '12031990'.split('')).value, '12/03/1990');
});

test('borrar de atrás hacia adelante siempre termina (no se traba)', () => {
    let s = { value: '12/03/1990', caret: 10 };
    for (let i = 0; i < 12 && s.value !== ''; i++) s = press(s, 'Backspace');
    assert.equal(s.value, '');
});

test('pegar en distintos formatos da dd/mm/aaaa', () => {
    const paste = (raw) => DateInput.editAt(raw, raw.length, { inputType: 'insertFromPaste' }).value;
    assert.equal(paste('1/3/1990'), '01/03/1990');
    assert.equal(paste('12-03-1990'), '12/03/1990');
    assert.equal(paste('12031990'), '12/03/1990');
    assert.equal(paste('12/03/1990'), '12/03/1990');
});

test('el año queda intacto al corregir día o mes', () => {
    assert.equal(keys({ value: '12/03/1990', caret: 5 }, ['Backspace', '5']).value.slice(-4), '1990');
    assert.equal(keys({ value: '12/03/1990', caret: 2 }, ['Backspace', '5']).value.slice(-4), '1990');
});

test('el mensaje nombra el campo', () => {
    assert.match(isoFromDisplay('12/3', TODAY, { label: 'La fecha de pago' }).error, /^La fecha de pago debe tener el formato dd\/mm\/aaaa$/);
    assert.match(isoFromDisplay('31/02/2000', TODAY, { label: 'La fecha de inicio' }).error, /^La fecha de inicio no existe$/);
});

test('los campos que no son nacimiento aceptan fechas futuras', () => {
    assert.equal(isoFromDisplay('03/11/2026', TODAY, { label: 'La fecha de fin', allowFuture: true }).iso, '2026-11-03');
    assert.match(isoFromDisplay('03/11/2026', TODAY, { label: 'La fecha de fin', allowFuture: false }).error, /futura/);
});
