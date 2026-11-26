// El tamaño del envase, que no es lo mismo que la porción.
//
// Un Ades de soja viene en envase de 1 litro y su porción es un vaso de 200 ml.
// La migración 20 agregó la porción (serving_amount / serving_unit), que es la
// que se usa para convertir la tabla nutricional a valores por 100 g. Esto es
// otra cosa: lo que dice el envase en la góndola, y sirve para saber cuántas
// porciones rinde o para comparar precios.
function addPackageSize(db) {
    const columnas = db.prepare('PRAGMA table_info(ingredients)').all().map((c) => c.name);
    // Cantidad ya normalizada por Open Food Facts a gramos o mililitros.
    if (!columnas.includes('package_amount')) {
        db.exec('ALTER TABLE ingredients ADD COLUMN package_amount REAL');
    }
    // 'g' o 'mL'. Se guarda aparte porque un envase de 1000 puede ser de
    // cualquiera de las dos y el número solo no lo dice.
    if (!columnas.includes('package_unit')) {
        db.exec('ALTER TABLE ingredients ADD COLUMN package_unit TEXT');
    }
}

module.exports = { addPackageSize };
