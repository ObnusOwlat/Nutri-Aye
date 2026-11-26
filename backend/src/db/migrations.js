// Numbered schema migrations, recorded in schema_version.
// Migration 1 is the original idempotent schema, so existing databases adopt it safely.
// New changes go at the end as { version, name, up(db) } and never edit old ones.
const { db } = require('./connection');
const { logger } = require('../lib/logger');
const { createCatalogTables } = require('./schema/catalog');
const { createPatientTables } = require('./schema/patients');
const { migrateCategories } = require('./schema/categories');
const { createNutrientTables } = require('./schema/nutrients');
const { createPlannerTables } = require('./schema/planner');
const { createBillingTables } = require('./schema/billing');
const { createViews } = require('./schema/views');
const { createPortalTables } = require('./schema/portal');
const { createMealChecks } = require('./schema/portal-meals');
const { rebuildExerciseChecks } = require('./schema/portal-marks');
const { createPortalProgress } = require('./schema/portal-progress');
const { createPortalPush } = require('./schema/portal-push');
const { addWaterUndo } = require('./schema/portal-undo');
const { addProgression } = require('./schema/portal-progression');
const { createOrganizationTables } = require('./schema/organizations');
const { createWorkoutTables } = require('./schema/portal-workout');
const { rebuildDocumentTables } = require('./schema/billing-numbering');
const { createAuditLog } = require('./schema/audit');
const { createDayTemplates } = require('./schema/day-templates');
const { createServerFirstTables } = require('./schema/server-first');
const { addFoodGroups } = require('./schema/food-groups');
const { addActivityPlans } = require('./schema/activity-plans');
const { markParaguayFoods } = require('./schema/paraguay');
const { createAllergenTables, tagAllFoods } = require('./schema/allergens');
const { translateCatalogNames, translateBasicFoods } = require('./schema/spanish-names');
const { addPlannerWeeks } = require('./schema/planner-weeks');
const { createTargetTables, renameVitaminA } = require('./schema/targets');
const { createPaymentTables } = require('./schema/payments');
const { createActivityTemplates } = require('./schema/activity-templates');
const { createLabelScanTables } = require('./schema/label-scans');
const { createBarcodeTables } = require('./schema/barcodes');
const { addPackageSize } = require('./schema/package-size');
const { createAnamnesisTables } = require('./schema/anamnesis');
const { addStaffGoogle } = require('./schema/staff-google');
const { createLicenciasTables } = require('./schema/licencias');
const { addPatientCaloriesFlag } = require('./schema/patient-calories');

const { createRecipeCatalog } = require('./schema/recipe-catalog');
const { createPlannerItems } = require('./schema/planner-items');
const { addPortalPassword } = require('./schema/portal-password');
const { createPatientEvaluations } = require('./schema/patient-evaluations');

const MIGRATIONS = [
    {
        version: 1,
        name: 'esquema inicial',
        up(conn) {
            createCatalogTables(conn);
            createPatientTables(conn);
            migrateCategories(conn);
            createNutrientTables(conn);
            createPlannerTables(conn);
            createBillingTables(conn);
            createViews(conn);
        }
    },
    {
        version: 2,
        name: 'facturación en guaraníes por defecto',
        up(conn) {
            // SQLite cannot change column defaults: new rows get them from the
            // validation layer; existing empty company/clients move to Paraguay
            conn.exec(`
                UPDATE billing_company SET country = 'Paraguay', currency = 'PYG' WHERE country = 'USA' AND currency = 'USD';
                UPDATE billing_clients SET country = 'Paraguay' WHERE country = 'USA';
            `);
        }
    },
    {
        version: 3,
        name: 'consultorios, usuarios, sesiones y desactivación en lugar de borrado',
        up: createOrganizationTables
    },
    {
        version: 4,
        name: 'numeración de facturas y presupuestos por consultorio',
        foreignKeysOff: true,
        checkTables: ['billing_invoices', 'billing_quotes', 'billing_invoice_items', 'billing_quote_items'],
        up: rebuildDocumentTables
    },
    {
        version: 5,
        name: 'registro de cambios (solo agregar)',
        up: createAuditLog
    },
    {
        version: 6,
        name: 'todo en el servidor: actividad física, medidas, planes y plantillas',
        up: createServerFirstTables
    },
    {
        version: 7,
        name: 'nombres de categorías y unidades en español',
        up: translateCatalogNames
    },
    {
        version: 8,
        name: 'nombres del catálogo básico de alimentos en español',
        up: translateBasicFoods
    },
    {
        version: 9,
        name: 'ajustes de metas nutricionales por paciente',
        up: createTargetTables
    },
    {
        version: 10,
        name: 'nombre de la vitamina A sin la sigla EAR',
        up: renameVitaminA
    },
    {
        version: 11,
        name: 'pagos de los recibos internos',
        up: createPaymentTables
    },
    {
        version: 12,
        name: 'subgrupos (origen) y forma de preparación de los alimentos; categorías del catálogo básico',
        up: addFoodGroups
    },
    {
        version: 13,
        name: 'semana de actividad física en plantillas y en la semana del paciente',
        up: addActivityPlans
    },
    {
        version: 14,
        name: 'alimentos que se consiguen en Paraguay y correcciones de traducción',
        up: markParaguayFoods
    },
    {
        version: 15,
        name: 'alérgenos de los alimentos (Open Food Facts + reglas) y de las alergias de los pacientes',
        up: createAllergenTables
    },
    {
        version: 16,
        name: 'rutinas de ejercicio (plantillas de actividad)',
        up: createActivityTemplates
    },
    {
        version: 17,
        name: 'carne importada (Nueva Zelanda, Australia) deja de figurar como de Paraguay',
        up: markParaguayFoods
    },
    {
        version: 18,
        name: 'plantillas de día (comidas)',
        up: createDayTemplates
    },
    {
        version: 19,
        name: 'las leches vegetales (almendras, arroz, soja, coco, avena) dejan de figurar como lácteos',
        up: (db) => tagAllFoods(db)
    },
    {
        version: 20,
        name: 'alimentos desde etiqueta (foto) o código de barras (OpenFoodFacts)',
        up: (db) => {
            createLabelScanTables(db);
            createBarcodeTables(db);
        }
    },
    {
        version: 21,
        name: 'tamaño del envase de los productos de góndola',
        up: addPackageSize
    },
    {
        version: 22,
        name: 'portal del paciente: acceso con Google, sesiones y ejercicios marcados',
        up: (db) => createPortalTables(db)
    },
    {
        version: 23,
        name: 'portal del paciente: comidas marcadas (seguí, salteé, otra cosa)',
        up: (db) => createMealChecks(db)
    },
    {
        version: 24,
        name: 'portal del paciente: marcas con receta o ejercicio guardados, fechas de creación y cambio',
        up: (db) => rebuildExerciseChecks(db)
    },
    {
        version: 25,
        name: 'portal del paciente: peso y cintura desde el celular, agua del día',
        up: (db) => createPortalProgress(db)
    },
    {
        version: 26,
        name: 'portal del paciente: avisos al celular (suscripciones, horarios y entregas)',
        up: (db) => createPortalPush(db)
    },
    {
        version: 27,
        name: 'portal del paciente: deshacer el agua toque a toque',
        up: (db) => addWaterUndo(db)
    },
    {
        version: 28,
        name: 'portal del paciente: esfuerzo de cada ejercicio y sugerencias de progresión',
        up: (db) => addProgression(db)
    },
    {
        version: 29,
        name: 'login del personal con Google (vínculo por sub y clave opcional)',
        up: (db) => addStaffGoogle(db)
    },
    {
        version: 30,
        name: 'portal del paciente: sesión de entrenamiento y series',
        up: (db) => createWorkoutTables(db)
    },
    {
        version: 31,
        name: 'licencias: planes, suscripciones pagadas, pausa de accesos por cupo y personal de plataforma',
        up: (db) => createLicenciasTables(db)
    },
    {
        version: 32,
        name: 'pacientes: mostrar u ocultar en el portal las calorías de las recetas',
        up: (db) => addPatientCaloriesFlag(db)
    },
    { version: 33, name: 'recetas comunes: procedencia del catálogo', up: createRecipeCatalog },
    { version: 34, name: 'comidas como lista: elementos de la semana y del plan', up: createPlannerItems },
    { version: 35, name: 'portal del paciente: clave opcional por acceso y enlaces de un solo uso', up: addPortalPassword },
    { version: 36, name: 'semanas del planificador: cuatro semanas, ciclo del paciente y versiones de semana', up: addPlannerWeeks },
    { version: 37, name: 'evaluaciones nutricionales guardadas por paciente', up: createPatientEvaluations },
    { version: 38, name: 'anamnesis: historia clínica por paciente y fecha de diagnóstico de condiciones', up: createAnamnesisTables }
];

function migrate() {
    db.exec(`CREATE TABLE IF NOT EXISTS schema_version (
        version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`);
    // Every migration not applied yet, in order: a lower number merged later
    // (another branch) still runs instead of being skipped
    const applied = new Set(db.prepare('SELECT version FROM schema_version').all().map(r => r.version));
    for (const m of MIGRATIONS.filter(x => !applied.has(x.version))) {
        // Table rebuilds need foreign keys off (cannot change inside a transaction)
        if (m.foreignKeysOff) db.pragma('foreign_keys = OFF');
        try {
            db.transaction(() => {
                m.up(db);
                const broken = (m.checkTables || []).flatMap(t => db.pragma(`foreign_key_check(${t})`));
                if (broken.length) throw new Error(`La migración ${m.version} dejaría referencias rotas`);
                db.prepare('INSERT INTO schema_version (version, name) VALUES (?, ?)').run(m.version, m.name);
            })();
        } finally {
            if (m.foreignKeysOff) db.pragma('foreign_keys = ON');
        }
        logger.info({ version: m.version }, `Migración aplicada: ${m.name}`);
    }
}

module.exports = { migrate, MIGRATIONS };
