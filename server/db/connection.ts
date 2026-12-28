import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import "server-only";
import { backfillClassification } from "../classification/backfill";
import { initialize, optimize } from "./migrations";

export const dataDirectory = process.env.NESTEGG_DATA_DIR ?? join(process.cwd(), "data");
let connection: DatabaseSync | undefined;

export function database() {
  if (!connection) {
    mkdirSync(dataDirectory, { recursive: true });
    const db = new DatabaseSync(join(dataDirectory, "nestegg.sqlite"));
    try {
      initialize(db);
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
