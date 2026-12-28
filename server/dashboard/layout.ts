import type { DatabaseSync } from "node:sqlite";
import { column, completeLayout, type Placed } from "../../lib/dashboard.ts";
import { writeTransaction } from "../transactions/store.ts";

export function loadLayout(db: DatabaseSync, userId: number): Placed[] {
  return completeLayout(db.prepare("SELECT widget AS key, side, hidden FROM dashboard_widgets WHERE user_id = ? ORDER BY side, position, widget")
    .all(userId).map((row) => ({ ...row })));
}

export function saveLayout(db: DatabaseSync, userId: number, list: unknown) {
  const layout = completeLayout(list);
  writeTransaction(db, () => {
    db.prepare("DELETE FROM dashboard_widgets WHERE user_id = ?").run(userId);
    const add = db.prepare("INSERT INTO dashboard_widgets (user_id, widget, side, position, hidden) VALUES (?, ?, ?, ?, ?)");
    for (const side of ["left", "right"] as const) {
      column(layout, side).forEach((item, position) => add.run(userId, item.key, side, position, Number(item.hidden)));
    }
  });
}

export function resetLayout(db: DatabaseSync, userId: number) {
  db.prepare("DELETE FROM dashboard_widgets WHERE user_id = ?").run(userId);
}
