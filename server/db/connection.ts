import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import "server-only";
import { backfillClassification } from "../classification/backfill";
import { optimize } from "./migrations";
import { openDatabase } from "./open";

export const dataDirectory = process.env.NESTEGG_DATA_DIR ?? join(process.cwd(), "data");
let connection: DatabaseSync | undefined;

export function database() {
  if (!connection) {
    const db = openDatabase(dataDirectory);
    try {
      backfillClassification(db);
      optimize(db);
      connection = db;
    } catch (error) {
      db.close();
      throw error;
    }
  }
  return connection;
}
