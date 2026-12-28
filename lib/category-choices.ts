import { categoryHierarchy } from "./categories.ts";

export type CategoryChoice = { id: number; name: string; color: string; icon: string; group: string; label: string; disabled: boolean };

const order = { income: 0, expense: 1, transfer: 2 };

type Record = { id: number; name: string; parent_id: number | null; color: string; icon: string; type: "income" | "expense" | "transfer"; disabled: number };

/** Every category in picking order, each under the name of its top-level group. */
export function categoryChoices(list: Record[]): CategoryChoice[] {
  const sorted = [...list].sort((a, b) => order[a.type] - order[b.type]);
  const byId = new Map(list.map((category) => [category.id, category.name]));
  return categoryHierarchy(sorted).map(({ category, ancestors, label }) => ({
    id: category.id, color: category.color, icon: category.icon, disabled: Boolean(category.disabled), label,
    group: byId.get(ancestors[0] ?? category.id)!,
    name: ancestors.length ? label.split(" / ").slice(1).join(" / ") : category.name,
  }));
}
