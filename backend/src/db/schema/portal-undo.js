// Patient portal, water: "Deshacer" takes back the last tap that is still applied. An undo is a row of
// water_entries that names the tap it takes back (undoes). Nothing is deleted: a tap is undone once.

function addWaterUndo(db) {
    db.exec(`ALTER TABLE water_entries ADD COLUMN undoes TEXT;`);
}

module.exports = { addWaterUndo };
