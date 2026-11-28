import { expect, test } from "bun:test";
import { buildGroceryList, type IngredientLine } from "./grocery";

const l = (name: string, quantity: number | null = null, unit: string | null = null): IngredientLine => ({ name, quantity, unit });
const shown = (lines: IngredientLine[]) => buildGroceryList(lines).map(({ name, quantity, unit }) => [name, quantity, unit]);

const cases: [string, IngredientLine[], [string, number | null, string | null][]][] = [
  ["same name and unit from two recipes sum into one line", [l("rice", 200, "g"), l("rice", 300, "g")], [["rice", 500, "g"]]],
  ["names match ignoring case and surrounding spaces", [l(" Rice ", 200, "g"), l("rice", 100, "g")], [["Rice", 300, "g"]]],
  ["same name, different unit stays separate", [l("rice", 200, "g"), l("rice", 1, "cup")], [["rice", 1, "cup"], ["rice", 200, "g"]]],
  ["units match ignoring case and spaces", [l("rice", 200, "G"), l("rice", 100, " g ")], [["rice", 300, "g"]]],
  ["no unit on both sums", [l("egg", 2), l("egg", 3, "")], [["egg", 5, null]]],
  ["a line without a quantity stays beside the summed line", [l("salt"), l("salt", 1), l("Salt", 2)], [["salt", 3, null], ["salt", null, null]]],
  ["a quantity-less line with a unit stays beside the summed one", [l("oil", null, "tbsp"), l("oil", 2, "tbsp")], [["oil", 2, "tbsp"], ["oil", null, "tbsp"]]],
  ["two quantity-less lines become one", [l("pepper"), l("Pepper ")], [["pepper", null, null]]],
  ["a recipe planned twice counts twice", [l("onion", 1), l("garlic", 2, "clove"), l("onion", 1), l("garlic", 2, "clove")], [["garlic", 4, "clove"], ["onion", 2, null]]],
  ["decimals are rounded so 0.1 + 0.2 is 0.3", [l("milk", 0.1, "l"), l("milk", 0.2, "l")], [["milk", 0.3, "l"]]],
  ["empty plan gives an empty list", [], []],
];

for (const [name, input, expected] of cases) {
  test(name, () => expect(shown(input)).toEqual(expected));
}

test("nothing is dropped: one output line per distinct name, unit and has-quantity", () => {
  const names = ["Rice", "rice ", "egg", "Egg"];
  const units = [null, "", "g", "G", "cup"];
  const qtys = [null, 1, 2.5];
  const input = names.flatMap((n) => units.flatMap((u) => qtys.map((q) => l(n, q, u))));
  const distinct = new Set(input.map((x) => `${x.name.trim().toLowerCase()}|${x.unit?.trim().toLowerCase() || ""}|${x.quantity === null}`));
  const out = buildGroceryList(input);
  expect(out.length).toBe(distinct.size);
  expect(new Set(out.map((x) => x.key)).size).toBe(out.length);
});
