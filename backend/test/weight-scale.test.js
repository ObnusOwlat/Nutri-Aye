// The weight scale is shared by the printed progress and the portal: same numbers in both.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { weightScale } = require('../../frontend/public/js/weight-scale');

test('la escala tiene al menos 2 kg de rango y 15 % de margen a cada lado', () => {
    const s = weightScale([80, 82]);
    assert.equal(s.min, 80);
    assert.equal(s.max, 82);
    assert.ok(Math.abs((s.hi - s.lo) - (2 * 1.3)) < 1e-9, '2 kg más 15 % de cada lado');
    const wide = weightScale([70, 90]);
    assert.ok(Math.abs((wide.hi - wide.lo) - 20 * 1.3) < 1e-9, '20 kg más 15 % de cada lado');
});

test('una sola medida o ninguna: escala con 2 kg de rango; sin datos, null', () => {
    const one = weightScale([80]);
    assert.equal(one.min, 80);
    assert.ok(one.lo < 80 && one.hi > 80);
    assert.equal(weightScale([]), null);
    assert.equal(weightScale(['x', null]), null);
});
