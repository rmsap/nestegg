"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { today } from "../../lib/dates";
import { parseAmount } from "../../lib/finance";
import {
  assumptions, cleanEvent, emptyScenario, limits, parsePercent, type Overrides, type Scenario,
} from "../../lib/forecast-scenario";
import { readId } from "../../lib/forms";
import { database } from "../../server/db/connection";
import { forecastData, forecastInput } from "../../server/forecast/data";
import {
  createScenario, deleteScenario, findScenario, ForecastError, renameScenario, saveScenario, scenarios,
} from "../../server/forecast/scenarios";
import { currentUser } from "../../server/session";

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};

/** Where to go back to: the same comparison and money switch. */
function back(form: FormData, id: number, notice: string) {
  const view = new URLSearchParams(text(form, "view"));
  const next = new URLSearchParams();
  if (id) next.set("scenario", String(id));
  const compare = readId(view.get("compare"));
  if (compare && compare !== id) next.set("compare", String(compare));
  if (view.get("money") === "future") next.set("money", "future");
  next.set("notice", notice);
  return `/forecast?${next}`;
}

async function attempt(form: FormData, notice: string, work: (userId: number) => number): Promise<string> {
  const user = await currentUser();
  let id: number;
  try {
    id = work(user.id);
  } catch (error) {
    if (error instanceof ForecastError) return error.message;
    throw error;
  }
  revalidatePath("/forecast");
  redirect(back(form, id, notice));
}

/** Changes the scenario on screen, saving the plan from your data as "Base plan" the first time. */
function change(userId: number, form: FormData, edit: (scenario: Scenario) => void) {
  const db = database();
  const chosen = readId(form.get("id"));
  const found = chosen ? findScenario(db, userId, chosen) : scenarios(db, userId)[0];
  const scenario = found?.scenario ?? emptyScenario();
  edit(scenario);
  if (!found) return createScenario(db, userId, "Base plan", scenario);
  saveScenario(db, userId, found.id, scenario);
  return found.id;
}

export async function saveAssumptions(form: FormData) {
  return attempt(form, "Assumptions saved", (userId) => change(userId, form, (scenario) => {
    const data = forecastData(database(), userId, today());
    const usual = forecastInput(data, emptyScenario(), today());
    const defaults: Required<Overrides> = {
      years: usual.years, income: usual.incomeCents, spending: usual.spendingCents, investShare: usual.investShareBps, ...usual.rates,
    };
    const overrides: Overrides = {};
    for (const [name, rule] of Object.entries(assumptions) as [keyof Overrides, typeof assumptions[keyof Overrides]][]) {
      const typed = text(form, name);
      if (!typed) continue;
      const value = rule.kind === "money" ? parseAmount(typed) : rule.kind === "rate" ? parsePercent(typed) : /^\d{1,3}$/.test(typed) ? Number(typed) : null;
      if (value === null || value < rule.min || value > rule.max) {
        const scaled = rule.kind === "rate" ? 100 : 1;
        throw new ForecastError(rule.kind === "money" ? `Enter a valid amount for ${rule.label.toLowerCase()}`
          : `${rule.label} must be from ${rule.min / scaled} to ${rule.max / scaled}`);
      }
      // A figure left as it was keeps following the data.
      if (value !== defaults[name]) overrides[name] = value;
    }
    scenario.overrides = overrides;
  }));
}

export async function saveEvent(form: FormData) {
  return attempt(form, "Event saved", (userId) => change(userId, form, (scenario) => {
    const now = today();
    const earliest = Number(now.slice(0, 4)) + (now.slice(5, 7) === "12" ? 1 : 0), latest = Number(now.slice(0, 4)) + limits.yearsAhead;
    const year = (name: string, label: string) => {
      const value = Number(text(form, name));
      if (!Number.isInteger(value) || value < earliest || value > latest) throw new ForecastError(`${label} must be from ${earliest} to ${latest}`);
      return value;
    };
    const amount = (name: string, label: string, empty?: number) => {
      const typed = text(form, name);
      const value = !typed && empty !== undefined ? empty : parseAmount(typed);
      if (value === null) throw new ForecastError(`Enter a valid ${label}`);
      return value;
    };
    const type = text(form, "type");
    let raw: unknown;
    if (type === "retirement") {
      raw = { type, year: year("year", "Year"), pensionCents: amount("pension", "pension", 0) };
    } else if (type === "home") {
      const value = amount("value", "home price"), down = amount("down", "down payment");
      const rate = parsePercent(text(form, "rate") || "0"), term = Number(text(form, "term"));
      if (rate === null || rate < 0 || rate > 3000) throw new ForecastError("Loan rate must be from 0 to 30");
      if (!Number.isInteger(term) || term < 1 || term > 40) throw new ForecastError("Loan term must be from 1 to 40 years");
      raw = {
        type, name: text(form, "name"), year: year("year", "Year"), valueCents: value, downCents: down,
        loanCents: amount("loan", "loan amount", Math.max(0, value - down)), aprBps: rate, termYears: term,
        replacesCents: amount("replaces", "monthly amount it replaces", 0),
      };
    } else {
      const repeat = text(form, "repeat");
      const from = year("from", "Start year");
      const to = repeat !== "once" && text(form, "to") ? year("to", "End year") : null;
      if (to !== null && to < from) throw new ForecastError("The end cannot be before the start");
      raw = { type, name: text(form, "name"), cents: amount("amount", "amount"), repeat, from, to };
    }
    const event = cleanEvent(raw);
    if (!event) throw new ForecastError("Enter a name of up to 60 characters");
    const at = text(form, "index");
    if (at && scenario.events[Number(at)]) scenario.events[Number(at)] = event;
    else if (at) throw new ForecastError("That event is no longer there");
    else scenario.events.push(event);
  }));
}

export async function removeEvent(form: FormData) {
  return attempt(form, "Event removed", (userId) => change(userId, form, (scenario) => {
    const at = Number(text(form, "index") || NaN);
    if (!scenario.events[at]) throw new ForecastError("That event is no longer there");
    scenario.events.splice(at, 1);
  }));
}

/** A new scenario starts as a copy of the one on screen. */
export async function addScenario(form: FormData) {
  return attempt(form, "Scenario added", (userId) => {
    const db = database();
    const chosen = readId(form.get("id"));
    // Checked first so that a refused name leaves no copy behind.
    if (!text(form, "name") || text(form, "name").length > 60) throw new ForecastError("Enter a name of up to 60 characters");
    const scenario = chosen ? findScenario(db, userId, chosen).scenario : emptyScenario();
    // The first one added keeps the plan it was copied from, so the two can be compared.
    if (!scenarios(db, userId).length && text(form, "name").toLowerCase() !== "base plan") createScenario(db, userId, "Base plan", scenario);
    return createScenario(db, userId, text(form, "name"), scenario);
  });
}

export async function changeName(form: FormData) {
  return attempt(form, "Scenario renamed", (userId) => {
    const id = readId(form.get("id"));
    renameScenario(database(), userId, id, text(form, "name"));
    return id;
  });
}

export async function removeScenario(form: FormData) {
  return attempt(form, "Scenario deleted", (userId) => {
    deleteScenario(database(), userId, readId(form.get("id")));
    return 0;
  });
}
