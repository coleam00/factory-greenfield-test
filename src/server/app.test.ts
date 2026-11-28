import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { createApp } from "./app";
import { openDb, recordEvent, type Week } from "./db";

let dir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "app-test-"));
  db = openDb(join(dir, "app.db"));
});

afterEach(() => {
  db.close(); // close before deleting: Windows refuses to delete an open file
  rmSync(dir, { recursive: true, force: true });
});

test("health answers ok", async () => {
  const res = await createApp(db).request("/health");
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("ok");
});

test("events are counted by type, with zeros for types not seen", async () => {
  expect(await (await createApp(db).request("/api/events/count")).json()).toEqual({ opened: 0 });
  recordEvent(db, "opened");
  recordEvent(db, "opened");
  expect(await (await createApp(db).request("/api/events/count")).json()).toEqual({ opened: 2 });
});

test("stats prints the same format with no database at all", () => {
  const empty = mkdtempSync(join(tmpdir(), "stats-test-"));
  try {
    const p = Bun.spawnSync(["bun", "scripts/stats.ts"], { env: { ...process.env, DATA_DIR: empty }, stdout: "pipe" });
    expect(p.stdout.toString().trim()).toBe("opened 0");
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

const send = (method: string, path: string, body?: unknown) =>
  createApp(db).request(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/** Saves a recipe and returns its id. */
async function recipe(name: string, ingredients: { name: string; quantity?: number | null; unit?: string | null }[]) {
  const res = await send("POST", "/api/recipes", { name, ingredients });
  expect(res.status).toBe(201);
  const week = (await res.json()) as Week;
  return week.recipes.find((r) => r.name === name)!.id;
}

async function plan(weekday: number, recipeId: number): Promise<Week> {
  const res = await send("POST", "/api/plan", { weekday, recipeId });
  expect(res.status).toBe(201);
  return res.json() as Promise<Week>;
}

const list = (week: Week) => week.list.map((l) => [l.name, l.quantity, l.unit]);

test("two recipes sharing an ingredient in one unit on two days give one summed line", async () => {
  const curry = await recipe("Curry", [{ name: "rice", quantity: 200, unit: "g" }, { name: "onion", quantity: 1 }]);
  const pilaf = await recipe("Pilaf", [{ name: "Rice", quantity: 300, unit: "g" }]);
  await plan(0, curry);
  const week = await plan(2, pilaf);
  expect(list(week)).toEqual([["onion", 1, null], ["rice", 500, "g"]]);
});

test("same name in a different unit is its own line", async () => {
  const a = await recipe("A", [{ name: "rice", quantity: 200, unit: "g" }]);
  const b = await recipe("B", [{ name: "rice", quantity: 1, unit: "cup" }]);
  await plan(0, a);
  expect(list(await plan(1, b))).toEqual([["rice", 1, "cup"], ["rice", 200, "g"]]);
});

test("recipes and the plan survive closing and reopening the database", async () => {
  const a = await recipe("Curry", [{ name: "rice", quantity: 200, unit: "g" }, { name: "salt" }]);
  await plan(4, a);
  const before = await (await send("GET", "/api/week")).json();
  db.close();
  db = openDb(join(dir, "app.db"));
  expect(await (await send("GET", "/api/week")).json()).toEqual(before);
  expect((before as Week).plan).toHaveLength(1);
});

test("removing a recipe removes its plan entries and its list lines", async () => {
  const a = await recipe("Curry", [{ name: "rice", quantity: 200, unit: "g" }]);
  const b = await recipe("Soup", [{ name: "leek", quantity: 2 }]);
  await plan(0, a);
  await plan(3, a);
  await plan(1, b);
  const res = await send("DELETE", `/api/recipes/${a}`);
  expect(res.status).toBe(200);
  const week = (await res.json()) as Week;
  expect(week.recipes.map((r) => r.name)).toEqual(["Soup"]);
  expect(week.plan.map((p) => p.recipeId)).toEqual([b]);
  expect(list(week)).toEqual([["leek", 2, null]]);
});

test("removing a plan entry takes its lines off the list", async () => {
  const a = await recipe("Curry", [{ name: "rice", quantity: 200, unit: "g" }]);
  await plan(0, a);
  const entry = (await plan(1, a)).plan[1]!;
  const res = await send("DELETE", `/api/plan/${entry.id}`);
  expect(res.status).toBe(200);
  expect(list((await res.json()) as Week)).toEqual([["rice", 200, "g"]]);
});

const badRecipes: [string, unknown][] = [
  ["blank name", { name: " ", ingredients: [{ name: "rice" }] }],
  ["no ingredients", { name: "Curry", ingredients: [] }],
  ["blank ingredient name", { name: "Curry", ingredients: [{ name: "  ", quantity: 1 }] }],
  ["zero quantity", { name: "Curry", ingredients: [{ name: "rice", quantity: 0 }] }],
  ["text quantity", { name: "Curry", ingredients: [{ name: "rice", quantity: "2" }] }],
  ["non-text unit", { name: "Curry", ingredients: [{ name: "rice", quantity: 2, unit: 5 }] }],
  ["not JSON at all", undefined],
];
for (const [why, body] of badRecipes) {
  test(`a recipe with ${why} is refused with a message and nothing is saved`, async () => {
    const res = await send("POST", "/api/recipes", body);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBeTruthy();
    expect(((await (await send("GET", "/api/week")).json()) as Week).recipes).toEqual([]);
  });
}

test("planning refuses a bad weekday and an unknown recipe", async () => {
  const a = await recipe("Curry", [{ name: "rice" }]);
  for (const weekday of [-1, 7, 1.5, "1"]) expect((await send("POST", "/api/plan", { weekday, recipeId: a })).status).toBe(400);
  expect((await send("POST", "/api/plan", { weekday: 0, recipeId: a + 1 })).status).toBe(404);
});

test("removing what isn't there answers 404", async () => {
  expect((await send("DELETE", "/api/recipes/99")).status).toBe(404);
  expect((await send("DELETE", "/api/plan/99")).status).toBe(404);
});
