import type { DatabaseSync } from "node:sqlite";
import { limits, readScenario, type Scenario } from "../../lib/forecast-scenario.ts";

export class ForecastError extends Error {}

export type SavedScenario = { id: number; name: string; scenario: Scenario };

const gone = "That scenario is no longer available";

export function scenarios(db: DatabaseSync, userId: number): SavedScenario[] {
  return db.prepare("SELECT id, name, data FROM forecast_scenarios WHERE user_id = ? ORDER BY id").all(userId)
    .map((row) => ({ id: Number(row.id), name: String(row.name), scenario: readScenario(String(row.data)) }));
}

export function findScenario(db: DatabaseSync, userId: number, id: number): SavedScenario {
  const row = db.prepare("SELECT id, name, data FROM forecast_scenarios WHERE id = ? AND user_id = ?").get(id, userId);
  if (!row) throw new ForecastError(gone);
  return { id: Number(row.id), name: String(row.name), scenario: readScenario(String(row.data)) };
}

function checkName(db: DatabaseSync, userId: number, name: string, id = 0) {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 60) throw new ForecastError("Enter a name of up to 60 characters");
  if (db.prepare("SELECT 1 FROM forecast_scenarios WHERE user_id = ? AND name = ? AND id <> ?").get(userId, trimmed, id)) {
    throw new ForecastError("A scenario with that name already exists");
  }
  return trimmed;
}

function stored(scenario: Scenario) {
  if (scenario.events.length > limits.events) throw new ForecastError(`A scenario holds up to ${limits.events} events`);
  if (scenario.events.filter((event) => event.type === "retirement").length > 1) throw new ForecastError("A scenario has one retirement");
  const text = JSON.stringify(scenario);
  if (text.length > limits.data) throw new ForecastError("This scenario is too large to save");
  return text;
}

export function createScenario(db: DatabaseSync, userId: number, name: string, scenario: Scenario) {
  const count = Number(db.prepare("SELECT COUNT(*) AS n FROM forecast_scenarios WHERE user_id = ?").get(userId)?.n);
  if (count >= limits.scenarios) throw new ForecastError(`You can keep up to ${limits.scenarios} scenarios`);
  return Number(db.prepare("INSERT INTO forecast_scenarios (user_id, name, data) VALUES (?, ?, ?) RETURNING id")
    .get(userId, checkName(db, userId, name), stored(scenario))!.id);
}

export function saveScenario(db: DatabaseSync, userId: number, id: number, scenario: Scenario) {
  const result = db.prepare("UPDATE forecast_scenarios SET data = ? WHERE id = ? AND user_id = ?").run(stored(scenario), id, userId);
  if (!result.changes) throw new ForecastError(gone);
}

export function renameScenario(db: DatabaseSync, userId: number, id: number, name: string) {
  findScenario(db, userId, id);
  db.prepare("UPDATE forecast_scenarios SET name = ? WHERE id = ? AND user_id = ?").run(checkName(db, userId, name, id), id, userId);
}

export function deleteScenario(db: DatabaseSync, userId: number, id: number) {
  if (!db.prepare("DELETE FROM forecast_scenarios WHERE id = ? AND user_id = ?").run(id, userId).changes) throw new ForecastError(gone);
}
