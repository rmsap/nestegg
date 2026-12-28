import type { DatabaseSync } from "node:sqlite";
import { dated, parseReport, serializeReport, type ReportState } from "../../lib/reports.ts";
import { dateRange } from "../../lib/transaction-filters.ts";

export class ReportError extends Error {}

export type SavedReport = { id: number; name: string; params: string };

export function savedReports(db: DatabaseSync, userId: number) {
  return db.prepare("SELECT id, name, params FROM saved_reports WHERE user_id = ? ORDER BY name COLLATE NOCASE, id")
    .all(userId).map((row) => ({ id: Number(row.id), name: String(row.name), params: serializeReport(parseReport(String(row.params))).toString() }));
}

/** What gets stored: the view as the parser reads it, with a relative date range turned into dates when asked. */
export function reportParams(params: string, today: string, fixDates: boolean) {
  const state: ReportState = parseReport(params);
  if (fixDates) {
    const { start, end } = dateRange(state.filter, today);
    state.filter = dated(state.filter, start, end);
  }
  const text = serializeReport(state).toString();
  if (text.length > 8000) throw new ReportError("This report has too many filters to save");
  return text;
}

function checkName(db: DatabaseSync, userId: number, name: string, id = 0) {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 60) throw new ReportError("Enter a name of up to 60 characters");
  if (db.prepare("SELECT 1 FROM saved_reports WHERE user_id = ? AND name = ? AND id <> ?").get(userId, trimmed, id)) {
    throw new ReportError("A report with that name already exists");
  }
  return trimmed;
}

export function createReport(db: DatabaseSync, userId: number, name: string, params: string) {
  return Number(db.prepare("INSERT INTO saved_reports (user_id, name, params) VALUES (?, ?, ?) RETURNING id")
    .get(userId, checkName(db, userId, name), params)!.id);
}

/** Renames, and replaces the stored view when one is given. */
export function updateReport(db: DatabaseSync, userId: number, id: number, name: string, params: string | null) {
  if (!db.prepare("SELECT 1 FROM saved_reports WHERE id = ? AND user_id = ?").get(id, userId)) {
    throw new ReportError("This report is no longer available");
  }
  db.prepare("UPDATE saved_reports SET name = ?, params = COALESCE(?, params) WHERE id = ? AND user_id = ?")
    .run(checkName(db, userId, name, id), params, id, userId);
}

export function deleteReport(db: DatabaseSync, userId: number, id: number) {
  if (!db.prepare("DELETE FROM saved_reports WHERE id = ? AND user_id = ?").run(id, userId).changes) {
    throw new ReportError("This report is no longer available");
  }
}
