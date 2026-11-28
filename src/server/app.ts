import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import { addPlanEntry, addRecipe, countEvents, deletePlanEntry, deleteRecipe, readWeek } from "./db";
import type { IngredientLine } from "./grocery";

// The API. Every route the UI calls lives under /api. /health answers once the app can serve.
// Every route that changes the week answers with the whole week (recipes, plan and list).
export function createApp(db: Database): Hono {
  const app = new Hono();
  app.get("/health", (c) => c.text("ok"));
  app.get("/api/events/count", (c) => c.json(countEvents(db)));

  app.get("/api/week", (c) => c.json(readWeek(db)));

  app.post("/api/recipes", async (c) => {
    const recipe = parseRecipe(await c.req.json().catch(() => null));
    if (typeof recipe === "string") return c.json({ error: recipe }, 400);
    addRecipe(db, recipe.name, recipe.ingredients);
    return c.json(readWeek(db), 201);
  });

  app.delete("/api/recipes/:id", (c) => {
    if (!deleteRecipe(db, Number(c.req.param("id")))) return c.json({ error: "No such recipe." }, 404);
    return c.json(readWeek(db));
  });

  app.post("/api/plan", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { weekday?: unknown; recipeId?: unknown } | null;
    const weekday = body?.weekday;
    if (typeof weekday !== "number" || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      return c.json({ error: "Pick a day from Monday to Sunday." }, 400);
    }
    if (!addPlanEntry(db, weekday, Number(body?.recipeId))) return c.json({ error: "No such recipe." }, 404);
    return c.json(readWeek(db), 201);
  });

  app.delete("/api/plan/:id", (c) => {
    if (!deletePlanEntry(db, Number(c.req.param("id")))) return c.json({ error: "No such plan entry." }, 404);
    return c.json(readWeek(db));
  });

  return app;
}

/** The recipe to save, or the message saying why it can't be. */
function parseRecipe(body: unknown): { name: string; ingredients: IngredientLine[] } | string {
  const { name, ingredients } = (body ?? {}) as { name?: unknown; ingredients?: unknown };
  if (typeof name !== "string" || !name.trim()) return "Give the recipe a name.";
  if (!Array.isArray(ingredients) || ingredients.length === 0) return "Add at least one ingredient.";
  const lines: IngredientLine[] = [];
  for (const raw of ingredients) {
    const { name: n, quantity = null, unit = null } = (raw ?? {}) as { name?: unknown; quantity?: unknown; unit?: unknown };
    if (typeof n !== "string" || !n.trim()) return "Every ingredient needs a name.";
    if (quantity !== null && (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity <= 0)) {
      return `The quantity for ${n.trim()} must be a number above zero.`;
    }
    if (unit !== null && typeof unit !== "string") return `The unit for ${n.trim()} must be text.`;
    lines.push({ name: n.trim(), quantity, unit: unit?.trim() || null });
  }
  return { name: name.trim(), ingredients: lines };
}
