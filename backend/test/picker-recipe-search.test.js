// The "Elegir receta" modal has its own search box. Its id must not repeat one of the page's
// (index.html has #recipe-search for the Recetario): getElementById would return the hidden one
// and the modal's search would never filter the list.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '../../frontend/public');
const picker = fs.readFileSync(path.join(PUBLIC, 'js/planner-recipe-picker.js'), 'utf8');
const index = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');

const pageIds = new Set([...index.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));

test('el buscador del modal tiene un id propio, que no existe en la página', () => {
    const inTemplate = picker.match(/<input[^>]*id="(picker-recipe-search)"/);
    assert.ok(inTemplate, 'el input del modal debe llevar id="picker-recipe-search"');
    assert.equal(pageIds.has('picker-recipe-search'), false);
});

test('onOpen busca el mismo id que el modal crea', () => {
    assert.match(picker, /getElementById\('picker-recipe-search'\)/);
    assert.doesNotMatch(picker, /getElementById\('recipe-search'\)/);
});

test('ningún id del modal repite un id de la página', () => {
    const modalIds = [...picker.matchAll(/\sid="([^"$]+)"/g)].map(m => m[1]);
    const clashes = modalIds.filter(id => pageIds.has(id));
    assert.deepEqual(clashes, []);
});
