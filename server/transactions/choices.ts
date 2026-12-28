import type { DatabaseSync } from "node:sqlite";

export type Named = { id: number; name: string };
export type AccountChoice = Named & { kind: string; manual: number; closed: number };

/** What the filter panel and the transaction forms offer. */
export function accountChoices(db: DatabaseSync, userId: number) {
  return db.prepare(`SELECT id, COALESCE(display_name, name) AS name, kind, connection_id IS NULL AS manual, closed_at IS NOT NULL AS closed FROM accounts
    WHERE user_id = ? ORDER BY 2, id`)
    .all(userId).map((row) => ({ ...row })) as AccountChoice[];
}

export function merchantChoices(db: DatabaseSync, userId: number) {
  return db.prepare("SELECT id, name FROM merchants WHERE user_id = ? ORDER BY name").all(userId).map((row) => ({ ...row })) as Named[];
}
