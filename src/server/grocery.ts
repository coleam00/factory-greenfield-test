// The grocery list, built from the ingredient lines of every planned recipe. All combining
// rules live here, and nothing else lowercases or trims for matching.

export type IngredientLine = { name: string; quantity: number | null; unit: string | null };

/** One line of the list. `key` is stable and unique per line. */
export type GroceryLine = { key: string; name: string; quantity: number | null; unit: string | null };

/**
 * Combines ingredient lines into the grocery list. Pass one copy of a recipe's lines per plan
 * entry. Lines match on name and unit, both trimmed and lowercased; matching lines with a
 * quantity are summed. Nothing is dropped: a different unit is its own line, and lines without
 * a quantity stay beside the summed line rather than being folded into it.
 */
export function buildGroceryList(lines: IngredientLine[]): GroceryLine[] {
  const byKey = new Map<string, GroceryLine & { sortName: string }>();
  for (const line of lines) {
    const name = line.name.trim();
    const sortName = name.toLowerCase();
    const unit = line.unit?.trim().toLowerCase() || null;
    const hasQty = line.quantity !== null;
    const key = `${sortName}|${unit ?? ""}|${hasQty ? "q" : "n"}`;
    const seen = byKey.get(key);
    if (!seen) byKey.set(key, { key, name, quantity: line.quantity, unit, sortName });
    else if (seen.quantity !== null && line.quantity !== null) seen.quantity = round(seen.quantity + line.quantity);
  }
  return [...byKey.values()]
    .sort((a, b) => cmp(a.sortName, b.sortName) || cmp(a.unit ?? "", b.unit ?? "") || Number(a.quantity === null) - Number(b.quantity === null))
    .map(({ sortName: _, ...line }) => line);
}

const round = (n: number) => Math.round(n * 1000) / 1000;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
