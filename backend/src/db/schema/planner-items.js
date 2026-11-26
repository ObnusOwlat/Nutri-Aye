// Parte 3b-1: una comida es una lista de elementos (receta o alimento suelto).
// Tablas nuevas para la semana y para el plan del paciente, con el llenado desde las tablas viejas
// (una receta por comida). Nada se borra: lo que sale se desactiva (deactivated_at).
function createPlannerItems(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS week_planner_items (
            id TEXT PRIMARY KEY,
            planner_id TEXT NOT NULL REFERENCES week_planner(id) ON DELETE CASCADE,
            day TEXT NOT NULL,
            meal_type TEXT NOT NULL,
            position INTEGER NOT NULL,
            kind TEXT NOT NULL CHECK (kind IN ('recipe', 'food')),
            recipe_id TEXT REFERENCES recipes(id),
            ingredient_id TEXT REFERENCES ingredients(id),
            grams REAL,
            custom_lines TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            deactivated_at TEXT,
            deactivated_by TEXT,
            CHECK ((kind = 'recipe' AND recipe_id IS NOT NULL AND ingredient_id IS NULL AND grams IS NULL)
                OR (kind = 'food' AND ingredient_id IS NOT NULL AND recipe_id IS NULL AND grams > 0 AND custom_lines IS NULL))
        );
        CREATE INDEX IF NOT EXISTS idx_week_planner_items_slot ON week_planner_items(planner_id, day, meal_type);

        CREATE TABLE IF NOT EXISTS patient_plan_items (
            id TEXT PRIMARY KEY,
            patient_plan_id TEXT NOT NULL REFERENCES patient_plans(id) ON DELETE CASCADE,
            day TEXT NOT NULL,
            meal_type TEXT NOT NULL,
            position INTEGER NOT NULL,
            kind TEXT NOT NULL CHECK (kind IN ('recipe', 'food')),
            recipe_id TEXT REFERENCES recipes(id),
            ingredient_id TEXT REFERENCES ingredients(id),
            grams REAL,
            custom_lines TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            deactivated_at TEXT,
            deactivated_by TEXT,
            CHECK ((kind = 'recipe' AND recipe_id IS NOT NULL AND ingredient_id IS NULL AND grams IS NULL)
                OR (kind = 'food' AND ingredient_id IS NOT NULL AND recipe_id IS NULL AND grams > 0 AND custom_lines IS NULL))
        );
        CREATE INDEX IF NOT EXISTS idx_patient_plan_items_slot ON patient_plan_items(patient_plan_id, day, meal_type);
    `);
    backfillItems(db);
}

// Each recipe of a week's old table becomes a first element of its meal, in the order they were stored.
// Only slots without recipe elements yet are filled, so running it again adds nothing.
// Patient plans are NOT copied (design §10): they are read from patient_plan_meals until they are saved again.
function backfillItems(db) {
    db.exec(`
        INSERT INTO week_planner_items (id, planner_id, day, meal_type, position, kind, recipe_id, created_at)
        SELECT lower(hex(randomblob(16))), m.planner_id, m.day, m.meal_type,
            ROW_NUMBER() OVER (PARTITION BY m.planner_id, m.day, m.meal_type ORDER BY m.rowid), 'recipe', m.recipe_id, m.created_at
        FROM week_planner_meals m
        WHERE m.recipe_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM week_planner_items i WHERE i.planner_id = m.planner_id AND i.day = m.day AND i.meal_type = m.meal_type);
    `);
}

module.exports = { createPlannerItems, backfillItems };
