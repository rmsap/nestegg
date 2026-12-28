import type { DatabaseSync } from "node:sqlite";

export const reviewModes = ["all", "uncertain", "none"] as const;
export type ReviewMode = typeof reviewModes[number];
export type Preferences = { reviewMode: ReviewMode; countPending: boolean };

export function preferences(db: DatabaseSync, userId: number): Preferences {
  const row = db.prepare("SELECT review_mode, count_pending FROM users WHERE id = ?").get(userId);
  return {
    reviewMode: reviewModes.find((mode) => mode === row?.review_mode) ?? "uncertain",
    countPending: row?.count_pending !== 0,
  };
}

export function setPreferences(db: DatabaseSync, userId: number, { reviewMode, countPending }: Preferences) {
  db.prepare("UPDATE users SET review_mode = ?, count_pending = ? WHERE id = ?").run(reviewMode, Number(countPending), userId);
}
