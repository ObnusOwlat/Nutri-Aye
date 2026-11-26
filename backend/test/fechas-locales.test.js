// Fechas civiles: cada archivo de node:test corre en su propio proceso.
process.env.TZ = 'America/Asuncion';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ageOf } = require('../src/lib/age');
const NIGHT = '2026-11-05T01:30:00Z'; // 4/11, 22:30 en Paraguay

function stateAt(instant) {
    class Clock extends Date {
        constructor(...args) { super(...(args.length ? args : [instant])); }
        static now() { return Date.parse(instant); }
    }
    const ctx = vm.createContext({ Date: Clock, Intl, document: { addEventListener() {} }, StateConstants: {} });
    const js = path.join(__dirname, '../../frontend/public/js');
    const html = fs.readFileSync(path.join(js, '../index.html'), 'utf8');
    if (html.includes('js/civil-date.js')) vm.runInContext(fs.readFileSync(path.join(js, 'civil-date.js'), 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(path.join(js, 'state/core.js'), 'utf8'), ctx);
    return vm.runInContext('State', ctx);
}

test('a las 22:30 de Paraguay el plan y los cobros siguen usando el día 4, no mañana en UTC', () => {
    assert.equal(stateAt(NIGHT)._today(), '2026-11-04');
});

test('la edad no se adelanta la víspera del cumpleaños y coincide entre pantalla y servidor', () => {
    const state = stateAt(NIGHT);
    assert.equal(state.calculateAge('2000-11-05'), 25);
    assert.equal(ageOf('2000-11-05', new Date(NIGHT)), 25);
    assert.equal(stateAt('2026-11-05T15:00:00Z').calculateAge('2000-11-05'), 26);
});


const civil = require('../../frontend/public/js/civil-date');

test('fecha inválida, futura y desconocida no producen una edad clínica', () => {
    for (const birth of [null, '', 'no-fecha', '2001-02-29', '2000-13-01', '2027-01-01']) {
        assert.equal(civil.ageOn(birth, '2026-11-04'), null);
    }
    assert.equal(civil.ageOn('2000-11-04', '2026-11-04'), 26);
    assert.equal(civil.ageOn('2000-11-04T00:00:00Z', '2026-11-04'), 26);
});

test('29 de febrero cumple el 1 de marzo cuando el año no es bisiesto', () => {
    assert.equal(civil.ageOn('2000-02-29', '2025-02-28'), 24);
    assert.equal(civil.ageOn('2000-02-29', '2025-03-01'), 25);
    assert.equal(civil.ageOn('2000-02-29', '2024-02-29'), 24);
});

test('la zona explícita del servidor no depende del calendario de su sistema', () => {
    assert.equal(civil.today(new Date(NIGHT), 'UTC'), '2026-11-05');
    assert.equal(civil.today(new Date(NIGHT), 'America/Asuncion'), '2026-11-04');
    assert.equal(ageOf('2000-11-05', new Date(NIGHT)), 25);
});
