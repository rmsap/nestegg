import type { DatabaseSync } from "node:sqlite";

export type Tag = { id: number; name: string; color: string; count: number };

export class TagError extends Error {}

export function tagList(db: DatabaseSync, userId: number) {
  return db.prepare(`
    SELECT g.id, g.name, g.color, COUNT(l.id) AS count
    FROM tags g
    LEFT JOIN transaction_tags tt ON tt.tag_id = g.id
    LEFT JOIN ledger l ON l.id = tt.transaction_id AND l.user_id = g.user_id AND l.hidden = 0
    WHERE g.user_id = ? GROUP BY g.id ORDER BY g.name
  `).all(userId).map((row) => ({ ...row })) as Tag[];
}

export function addDefaultTags(db: DatabaseSync, userId: number) {
  const add = db.prepare("INSERT INTO tags (user_id, name, color) VALUES (?, ?, ?) ON CONFLICT DO NOTHING");
  add.run(userId, "Tax", "#2f7d5b");
  add.run(userId, "Reimburse", "#8a5a9e");
}

function check(db: DatabaseSync, userId: number, name: string, color: string, id = 0) {
  if (!name || name.length > 40) throw new TagError("Enter a name of up to 40 characters.");
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new TagError("Choose a color.");
  if (db.prepare("SELECT 1 FROM tags WHERE user_id = ? AND name = ? AND id <> ?").get(userId, name, id)) {
    throw new TagError("A tag with that name already exists.");
  }
}

export function createTag(db: DatabaseSync, userId: number, name: string, color: string) {
  check(db, userId, name, color);
  return Number(db.prepare("INSERT INTO tags (user_id, name, color) VALUES (?, ?, ?) RETURNING id").get(userId, name, color)?.id);
}

export function editTag(db: DatabaseSync, userId: number, id: number, name: string, color: string) {
  check(db, userId, name, color, id);
  if (!db.prepare("UPDATE tags SET name = ?, color = ? WHERE id = ? AND user_id = ?").run(name, color, id, userId).changes) {
    throw new TagError("This tag is no longer available.");
  }
}

export function deleteTag(db: DatabaseSync, userId: number, id: number) {
  if (!db.prepare("DELETE FROM tags WHERE id = ? AND user_id = ?").run(id, userId).changes) {
    throw new TagError("This tag is no longer available.");
  }
}
