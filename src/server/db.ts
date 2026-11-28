import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { buildGroceryList, type GroceryLine, type IngredientLine } from "./grocery";

// Every event the app records, named once. The server writes them and `bun run stats` reads them,
// so both import this list instead of typing the strings. Add your product's events here.
export const EVENT_TYPES = ["opened"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

// One SQLite file holds the app's data. Tables are created here, and schema changes
// are additive: add a table or a column, never drop or rename one.
export function openDb(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;"); // per connection; without it the cascades below do nothing
  db.exec(`CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    at TEXT NOT NULL
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS recipes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS ingredients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    quantity REAL,
    unit TEXT
  );`);
  // weekday: 0 = Monday ... 6 = Sunday, in the one current week.
  db.exec(`CREATE TABLE IF NOT EXISTS plan_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
  );`);
  return db;
}

export function recordEvent(db: Database, type: EventType, at = new Date()): void {
  db.query("INSERT INTO events (type, at) VALUES (?, ?)").run(type, at.toISOString());
}

/** How many events of each type were recorded. Types with none still appear, with 0. */
export function countEvents(db: Database): Record<EventType, number> {
  const counts = Object.fromEntries(EVENT_TYPES.map((t) => [t, 0])) as Record<EventType, number>;
  const rows = db.query("SELECT type, COUNT(*) AS n FROM events GROUP BY type").all() as { type: string; n: number }[];
  for (const row of rows) {
    if ((EVENT_TYPES as readonly string[]).includes(row.type)) counts[row.type as EventType] = row.n;
  }
  return counts;
}

export type Recipe = { id: number; name: string; ingredients: IngredientLine[] };
export type PlanEntry = { id: number; weekday: number; recipeId: number };
/** Everything the one screen shows. Every API change answers with this, so the UI never guesses what went stale. */
export type Week = { recipes: Recipe[]; plan: PlanEntry[]; list: GroceryLine[] };

/** Saves a recipe and its ingredient lines together. Units are stored as typed; matching is grocery.ts's job. */
export function addRecipe(db: Database, name: string, ingredients: IngredientLine[]): void {
  db.transaction(() => {
    const { id } = db
      .query("INSERT INTO recipes (name, created_at) VALUES (?, ?) RETURNING id")
      .get(name, new Date().toISOString()) as { id: number };
    const insert = db.query("INSERT INTO ingredients (recipe_id, position, name, quantity, unit) VALUES (?, ?, ?, ?, ?)");
    ingredients.forEach((line, i) => insert.run(id, i, line.name, line.quantity, line.unit));
  })();
}

/** Removes a recipe, its ingredients and every plan entry that used it. False when there was none. */
export function deleteRecipe(db: Database, id: number): boolean {
  return db.query("DELETE FROM recipes WHERE id = ?").run(id).changes > 0;
}

/** Places a recipe on a weekday. False when the recipe does not exist. */
export function addPlanEntry(db: Database, weekday: number, recipeId: number): boolean {
  if (!db.query("SELECT 1 FROM recipes WHERE id = ?").get(recipeId)) return false;
  db.query("INSERT INTO plan_entries (weekday, recipe_id, created_at) VALUES (?, ?, ?)").run(weekday, recipeId, new Date().toISOString());
  return true;
}

export function deletePlanEntry(db: Database, id: number): boolean {
  return db.query("DELETE FROM plan_entries WHERE id = ?").run(id).changes > 0;
}

export function readWeek(db: Database): Week {
  const recipes = db.query("SELECT id, name FROM recipes ORDER BY id").all() as { id: number; name: string }[];
  const rows = db
    .query("SELECT recipe_id AS recipeId, name, quantity, unit FROM ingredients ORDER BY recipe_id, position")
    .all() as (IngredientLine & { recipeId: number })[];
  const byRecipe = new Map<number, IngredientLine[]>(recipes.map((r) => [r.id, []]));
  for (const { recipeId, ...line } of rows) byRecipe.get(recipeId)?.push(line);
  const plan = db
    .query("SELECT id, weekday, recipe_id AS recipeId FROM plan_entries ORDER BY weekday, id")
    .all() as PlanEntry[];
  return {
    recipes: recipes.map((r) => ({ ...r, ingredients: byRecipe.get(r.id) ?? [] })),
    plan,
    list: buildGroceryList(plan.flatMap((p) => byRecipe.get(p.recipeId) ?? [])),
  };
}
