import { useEffect, useState, type FormEvent } from "react";
import type { Recipe, Week } from "../server/db";
import type { GroceryLine } from "../server/grocery";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

type Row = { name: string; quantity: string; unit: string };
const emptyRow = (): Row => ({ name: "", quantity: "", unit: "" });
// Text that isn't a number is sent as typed so the server refuses it, rather than saving no quantity.
const toQuantity = (typed: string) => (!typed.trim() ? null : Number.isFinite(Number(typed)) ? Number(typed) : typed);

// One screen: recipes, the week and the grocery list. Every request answers with the whole
// week, and the screen shows exactly that, so it never decides on its own what went stale.
export function App() {
  const [week, setWeek] = useState<Week | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Sends a request and shows the week it returns. True when it succeeded. */
  async function call(method: string, path: string, body?: unknown): Promise<boolean> {
    try {
      const res = await fetch(path, {
        method,
        headers: body === undefined ? undefined : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError((data as { error?: string } | null)?.error ?? `The server answered ${res.status}.`);
        return false;
      }
      setWeek(data as Week);
      setError(null);
      return true;
    } catch {
      setError("Could not reach the app. Is it running?");
      return false;
    }
  }

  useEffect(() => {
    void call("GET", "/api/week");
  }, []);

  return (
    <main>
      <style>{css}</style>
      <h1>Pantry Pilot</h1>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {week && (
        <>
          <GroceryList lines={week.list} />
          <ThisWeek week={week} call={call} />
          <Recipes week={week} call={call} />
        </>
      )}
    </main>
  );
}

type Call = (method: string, path: string, body?: unknown) => Promise<boolean>;

function GroceryList({ lines }: { lines: GroceryLine[] }) {
  return (
    <section>
      <h2>Grocery list</h2>
      {lines.length === 0 ? (
        <p className="hint">Put recipes on days of the week and their ingredients show up here.</p>
      ) : (
        <ul>
          {lines.map((l) => (
            <li key={l.key}>{[l.quantity, l.unit, l.name].filter((x) => x !== null).join(" ")}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ThisWeek({ week, call }: { week: Week; call: Call }) {
  const names = new Map(week.recipes.map((r) => [r.id, r.name]));
  return (
    <section>
      <h2>This week</h2>
      {DAYS.map((day, weekday) => (
        <div key={day} className="day">
          <h3>{day}</h3>
          <ul>
            {week.plan
              .filter((p) => p.weekday === weekday)
              .map((p) => (
                <li key={p.id} className="row">
                  <span className="grow">{names.get(p.recipeId)}</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirm(`Take ${names.get(p.recipeId)} off ${day}?`)) void call("DELETE", `/api/plan/${p.id}`);
                    }}
                  >
                    Remove
                  </button>
                </li>
              ))}
          </ul>
          {week.recipes.length > 0 && <AddToDay day={day} weekday={weekday} recipes={week.recipes} call={call} />}
        </div>
      ))}
    </section>
  );
}

function AddToDay({ day, weekday, recipes, call }: { day: string; weekday: number; recipes: Recipe[]; call: Call }) {
  const [recipeId, setRecipeId] = useState("");
  const chosen = recipes.some((r) => String(r.id) === recipeId) ? recipeId : "";
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        if (chosen) void call("POST", "/api/plan", { weekday, recipeId: Number(chosen) });
      }}
    >
      <select className="grow" aria-label={`Recipe for ${day}`} value={chosen} onChange={(e) => setRecipeId(e.target.value)}>
        <option value="">Choose a recipe</option>
        {recipes.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </select>
      <button type="submit" disabled={!chosen}>
        Add
      </button>
    </form>
  );
}

function Recipes({ week, call }: { week: Week; call: Call }) {
  return (
    <section>
      <h2>Recipes</h2>
      <ul>
        {week.recipes.map((r) => {
          const days = week.plan.filter((p) => p.recipeId === r.id).length;
          return (
            <li key={r.id} className="recipe">
              <div className="row">
                <strong className="grow">{r.name}</strong>
                <button
                  type="button"
                  onClick={() => {
                    const planned = days > 0 ? ` It is on the plan ${days} time${days === 1 ? "" : "s"}; those go too.` : "";
                    if (confirm(`Remove ${r.name}?${planned}`)) void call("DELETE", `/api/recipes/${r.id}`);
                  }}
                >
                  Remove
                </button>
              </div>
              <p className="hint">
                {r.ingredients.map((i) => [i.quantity, i.unit, i.name].filter((x) => x !== null).join(" ")).join(", ")}
              </p>
            </li>
          );
        })}
      </ul>
      <NewRecipe call={call} />
    </section>
  );
}

function NewRecipe({ call }: { call: Call }) {
  const [name, setName] = useState("");
  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const setRow = (i: number, change: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...change } : r)));

  async function save(e: FormEvent) {
    e.preventDefault();
    const ingredients = rows
      .filter((r) => r.name.trim() || r.quantity.trim() || r.unit.trim())
      .map((r) => ({ name: r.name, quantity: toQuantity(r.quantity), unit: r.unit || null }));
    // Clear the form only once the recipe is saved; a refusal keeps what was typed.
    if (await call("POST", "/api/recipes", { name, ingredients })) {
      setName("");
      setRows([emptyRow()]);
    }
  }

  return (
    <form onSubmit={save} className="new-recipe">
      <h3>New recipe</h3>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {rows.map((r, i) => (
        <div key={i} className="row">
          <input className="grow" aria-label={`Ingredient ${i + 1}`} placeholder="Ingredient" value={r.name} onChange={(e) => setRow(i, { name: e.target.value })} />
          <input className="narrow" aria-label={`Quantity ${i + 1}`} placeholder="Qty" inputMode="decimal" value={r.quantity} onChange={(e) => setRow(i, { quantity: e.target.value })} />
          <input className="narrow" aria-label={`Unit ${i + 1}`} placeholder="Unit" value={r.unit} onChange={(e) => setRow(i, { unit: e.target.value })} />
        </div>
      ))}
      <div className="row">
        <button type="button" onClick={() => setRows((rs) => [...rs, emptyRow()])}>
          Add ingredient
        </button>
        <button type="submit">Save recipe</button>
      </div>
    </form>
  );
}

// Works at 390 px: nothing has a fixed width, rows wrap, and long words break.
const css = `
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; overflow-wrap: anywhere; }
main { max-width: 640px; margin: 0 auto; padding: 1rem; }
ul { list-style: none; padding: 0; margin: 0.25rem 0; }
li { padding: 0.2rem 0; }
h3 { margin: 0.75rem 0 0.25rem; font-size: 1rem; }
input, select, button { font: inherit; padding: 0.35rem 0.5rem; min-width: 0; }
label input { display: block; width: 100%; margin: 0.25rem 0 0.5rem; }
.row { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin: 0.25rem 0; }
.grow { flex: 1 1 8rem; min-width: 0; }
.narrow { flex: 0 1 5rem; width: 5rem; }
.day { border-top: 1px solid #ddd; }
.recipe { border-top: 1px solid #ddd; }
.hint { color: #555; margin: 0.25rem 0; }
/* Sticky, so a refused save or remove is seen wherever on the page the owner pressed. */
.error { position: sticky; top: 0; z-index: 1; color: #a00; background: #fee; padding: 0.5rem; margin: 0; border: 1px solid #a00; }
`;
