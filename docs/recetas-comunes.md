# Recetas de la base común

La migración 33 agrega `recipes.source_recipe_id` y un índice único para el origen de las comunes. `org_id` ya admite NULL. La migración no publica recetas en ninguna instalación.

## Publicar la selección aprobada

El manifiesto `backend/data/recipe-catalog-2026-11-02.json` fija los 197 IDs aprobados y su organización de origen. No busca consultorios por nombre. No incluye la receta de Edu ni datos de pacientes.

La carga es un paso explícito posterior al despliegue y requiere autorización de producción, respaldo y esquema 33. Esta entrega NO lo ejecuta en producción.

Desde `backend/`, primero sobre una copia:

```bash
DB_PATH=/ruta/a/copia.sqlite node publish-recipe-catalog.js --manifest data/recipe-catalog-2026-11-02.json
DB_PATH=/ruta/a/copia.sqlite node publish-recipe-catalog.js --manifest data/recipe-catalog-2026-11-02.json --apply
```

Sin `--apply` solo valida y cuenta; `DB_PATH` es obligatorio y el archivo debe existir. El cargador no inicia la app ni ejecuta migraciones. Una instalación sin los 197 originales falla sin publicar nada; no se siembra automáticamente en instalaciones ajenas.

Las comunes ya publicadas se reconocen primero y no dependen de que su original siga activo. Para IDs nuevos, antes de escribir valida toda la tanda: origen aprobado, receta activa, al menos un ingrediente, gramos positivos y alimentos existentes, activos y con `org_id IS NULL`. Si una receta no cumple, se rechaza la tanda completa. No copia ni convierte alimentos privados.

Publica en una transacción con nuevos IDs determinísticos y `source_recipe_id` apuntando al original. No mueve ni cambia las recetas originales ni sus líneas o planes. La repetición no duplica ni sobreescribe comunes ya publicadas. Las notas privadas se conservan solo en el original; la común copia nombre, categoría, preparación y cantidades, con notas vacías.

## Lectura, escritura y copia

- Los consultorios leen comunes y propias activas. Las recetas privadas de otros consultorios siguen inaccesibles.
- Listados, bootstrap, estadísticas y sugerencias ocultan al dueño la común cuyo `source_recipe_id` corresponde a una receta propia, incluso si desactivó su original. Así el principal no ve cada receta dos veces.
- El detalle por ID sigue permitiendo resolver una común ya referida por un plan/portal; ocultar duplicados es una regla de descubrimiento, no revocación de referencias.
- La respuesta incluye `isCatalog` y `editable`. La interfaz abre las comunes solo para lectura y ofrece **Copiar a mis recetas** a administración y nutricionistas; recepción no ve esa acción y el servidor la rechaza con 403. Se pueden usar e imprimir sin copiarlas.
- `POST /api/recipes/:id/copy` crea un nuevo ID privado en la organización de sesión y audita la creación con `copiedFrom`. Si un alimento falta o dejó de estar disponible, devuelve 409 sin crear una copia parcial. No acepta un dueño desde el cliente. La copia se llama «nombre (copia)» y luego puede editarse.
- PUT, desactivar y reactivar una común devuelven 404. El guard de pertenencia se verifica antes de reemplazar sus ingredientes. Los alimentos de catálogo no se duplican al copiar una receta.
- Planificador, planes de ficha, análisis de nutrientes, sugerencias, portal y compras aceptan comunes. Bootstrap carga sus alimentos USDA/OFF para evitar totales o alérgenos incompletos.
- «Manzana» sigue buscando recetas que la contengan. Agregar alimentos sueltos corresponde a la Parte 3.

## Respaldo versión 6

El respaldo exporta las comunes con `source_recipe_id: null`, sin revelar el ID privado de su original. Incluye recetas propias y las comunes referidas por planes, historial de comidas o plantillas de día/semana del consultorio, con sus líneas, alimentos y porciones. No exporta todo el catálogo sin uso ni datos privados de otros consultorios. Sigue leyendo formatos 4 y 5.

Al restaurar:

1. Si la común existe, se mantiene la referencia. El snapshot no modifica su cabecera ni sus líneas. Lo mismo vale para alimentos y porciones globales existentes.
2. Si falta, se crea una copia PRIVADA con ID nuevo; se remapean referencias `recipe_id` y los IDs de las plantillas JSON. Nunca se crea catálogo desde un respaldo.
3. Restaurar otra vez el mismo snapshot reutiliza la copia privada creada para esa común, sin duplicarla ni agregar líneas repetidas.
4. Las recetas/ingredientes privados existentes de otros consultorios siguen rechazándose. La operación completa se revierte ante referencias inválidas.

`source_recipe_id` de una común indica su receta original. En una copia privada de recuperación indica el ID común faltante, para repetir la restauración sin duplicados; no concede permisos globales. Las copias privadas normales creadas por el botón no necesitan ese marcador.

## Verificación de entrega

- `test/recipe-catalog.test.js`: esquema sin siembra, manifiesto/carga idempotente y rechazo atómico, lectura/ocultamiento, guard de cabecera y líneas, copia/auditoría/aislamiento, planes, sugerencias, nutrición, portal y compras.
- `test/recipe-catalog-backup.test.js`: dependencias usadas, catálogo existente inmutable, catálogo ausente con ID nuevo y remapeo/repetición, referencias privadas ajenas y compatibilidad 4/5.
- `test/recipe-catalog-copy-check.js`: esquema y carga en proyección de recetas/alimentos sin pacientes; recibe ruta a SQLite y directorio de la extracción aprobada. No es parte de la suite automática ni busca bases reales por defecto.
- `test/recipe-catalog-browser-fixture.js`: entorno para navegador, solo datos ficticios y SQLite en RAM; no es producción ni arranca con npm start.

Las verificaciones sobre datos locales no prueban el estado actual de producción. Antes de desplegar: respaldo, migración 33 y validación sin `--apply` contra la copia del destino, seguido de carga explícita aprobada. Conservar el respaldo previo como vuelta atrás.

Las comidas guardadas en planes de ficha y las referencias de importación antigua conservan las recetas propias desactivadas. Los filtros de recetas activas del planificador y del análisis de nutrientes mantienen su comportamiento previo.
