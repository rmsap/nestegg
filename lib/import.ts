import { isAccountKind, type AccountKind } from "./accounts.ts";
import { earliestDate } from "./dates.ts";

export const maxImportBytes = 10 * 1024 * 1024;
export const maxImportRows = 50_000;

export type ImportKind = "transactions" | "balances";

export const transactionFields = {
  date: "Date", amount: "Amount", moneyOut: "Money out", moneyIn: "Money in", type: "Debit or credit", merchant: "Merchant",
  description: "Original description", category: "Category", account: "Account", notes: "Notes", tags: "Tags",
} as const;
export const balanceFields = { date: "Date", balance: "Balance", account: "Account" } as const;
export type Field = keyof typeof transactionFields | keyof typeof balanceFields;
export type Columns = Partial<Record<Field, number>>;

// First match wins, so the more exact names come first.
const names: Record<Field, string[]> = {
  date: ["date", "transaction date", "posted date", "posting date", "trans date"],
  amount: ["amount", "amount (usd)", "transaction amount", "value"],
  moneyOut: ["money out", "debit", "debit amount", "withdrawal", "withdrawals", "outflow"],
  moneyIn: ["money in", "credit", "credit amount", "deposit", "deposits", "inflow"],
  type: ["transaction type", "type", "debit or credit", "credit debit indicator"],
  merchant: ["merchant", "payee", "name", "description", "merchant name"],
  description: ["original description", "original statement", "statement", "full description", "description"],
  category: ["category", "category name"],
  account: ["account", "account name"],
  notes: ["notes", "note", "memo", "comments"],
  tags: ["tags", "labels", "label"],
  balance: ["balance", "value", "amount"],
};

const header = (text: string) => text.toLowerCase().replace(/[_\s]+/g, " ").trim();

export function guessColumns(kind: ImportKind, cells: string[]): Columns {
  const found: Columns = {}, used = new Set<number>(), list = cells.map(header);
  const fields = Object.keys(kind === "transactions" ? transactionFields : balanceFields) as Field[];
  for (const field of fields) {
    for (const name of names[field]) {
      const at = list.findIndex((cell, index) => cell === name && !used.has(index));
      if (at < 0) continue;
      found[field] = at;
      used.add(at);
      break;
    }
  }
  return found;
}

export const signs = {
  negative_out: "Money out is negative",
  positive_out: "Money out is positive",
  two_columns: "Money out and money in are separate columns",
  type_column: "A column says debit or credit",
} as const;
export type Sign = keyof typeof signs;

export function guessSign(columns: Columns): Sign {
  if (columns.amount === undefined && (columns.moneyOut !== undefined || columns.moneyIn !== undefined)) return "two_columns";
  return "negative_out";
}

export const dateFormats = { ymd: "Year-month-day", mdy: "Month/day/year", dmy: "Day/month/year" } as const;
export type DateFormat = keyof typeof dateFormats;

/** A date in the given order, or null. Two-digit years land in the hundred years ending ten ahead. */
export function parseDate(text: string, format: DateFormat, today: string) {
  const match = /^(\d{1,4})([-/.])(\d{1,2})\2(\d{1,4})(?:[ T].*)?$/.exec(text.trim());
  if (!match) return null;
  const [, first, , second, third] = match;
  const [year, month, day] = format === "ymd" ? [first, second, third] : format === "mdy" ? [third, first, second] : [third, second, first];
  if ((format === "ymd") !== (first.length === 4) || month.length > 2 || day.length > 2 || (year.length !== 4 && year.length !== 2)) return null;
  let full = Number(year);
  if (year.length === 2) full += full + 2000 > Number(today.slice(0, 4)) + 10 ? 1900 : 2000;
  const date = `${full}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const check = new Date(date + "T00:00:00Z");
  return Number.isFinite(check.getTime()) && check.toISOString().slice(0, 10) === date ? date : null;
}

/** The formats that read the most values. More than one means the file does not say which it is. */
export function detectDateFormats(values: string[], today: string): DateFormat[] {
  const counts = (Object.keys(dateFormats) as DateFormat[]).map((format) =>
    ({ format, count: values.reduce((sum, value) => sum + (parseDate(value, format, today) ? 1 : 0), 0) }));
  const best = Math.max(...counts.map((item) => item.count));
  return best ? counts.filter((item) => item.count === best).map((item) => item.format) : [];
}

export const historyRange = (date: string, today: string) => date >= earliestDate && date <= today;

const limit = 10_000_000_000;

/** Signed cents from text such as "-1,234.50", "($12)" or "$3". Never through a float. */
export function parseSigned(text: string) {
  let value = text.trim();
  let negative = false;
  if (value.startsWith("(") && value.endsWith(")")) [value, negative] = [value.slice(1, -1).trim(), true];
  value = value.replace(/^'(?=[-+])/, "");
  const sign = () => {
    if (value.startsWith("-") || value.startsWith("\u2212")) [value, negative] = [value.slice(1).trim(), !negative];
    else if (value.startsWith("+")) value = value.slice(1).trim();
  };
  sign();
  value = value.replace(/^(?:\$|USD ?)/i, "").trim();
  sign();
  const match = /^(\d{0,3}(?:,\d{3})+|\d*)(?:\.(\d{0,2})0*)?$/.exec(value);
  if (!match || !/\d/.test(value) || match[1].length > 15) return null;
  const cents = Number(match[1].replace(/,/g, "")) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents > limit) return null;
  return negative && cents ? -cents : cents;
}

export function guessKind(name: string): AccountKind {
  const text = name.toLowerCase();
  if (/card|visa|amex|credit(?! union)/.test(text)) return "credit_card";
  if (/loan|mortgage/.test(text)) return "loan";
  if (/401|403|ira\b|invest|brokerage|retire/.test(text)) return "investment";
  return "bank";
}

export type AccountChoice = { id: number } | { kind: AccountKind } | { skip: true };
export type CategoryChoice = number | "create" | "none";

export type ImportOptions = {
  kind: ImportKind;
  columns?: Columns;
  dateFormat?: DateFormat | null;
  sign?: Sign;
  /** Keyed by the name in the file, or "" when the file names no account. */
  accounts: [string, AccountChoice][];
  categories: [string, CategoryChoice][];
  includeDuplicates: boolean;
  /** Balances only: what is owed appears as a negative number. */
  owedIsNegative?: boolean;
};

const record = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const pairs = (value: unknown) => (Array.isArray(value) ? value.slice(0, 1000) : [])
  .filter((item): item is [string, unknown] => Array.isArray(item) && typeof item[0] === "string");
const id = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** Options as sent by the browser, with anything unexpected left out. */
export function readOptions(text: unknown): ImportOptions {
  let input: Record<string, unknown> = {};
  try {
    input = record(JSON.parse(typeof text === "string" && text.length <= 100_000 ? text : "{}"));
  } catch {}
  const kind: ImportKind = input.kind === "balances" ? "balances" : "transactions";
  const options: ImportOptions = { kind, accounts: [], categories: [], includeDuplicates: input.includeDuplicates === true };
  if (input.columns !== undefined) {
    const columns: Columns = {};
    for (const [field, at] of Object.entries(record(input.columns))) {
      if (Object.hasOwn(kind === "transactions" ? transactionFields : balanceFields, field) && Number.isInteger(at) && (at as number) >= 0) {
        columns[field as Field] = at as number;
      }
    }
    options.columns = columns;
  }
  if (typeof input.dateFormat === "string" && Object.hasOwn(dateFormats, input.dateFormat)) options.dateFormat = input.dateFormat as DateFormat;
  if (typeof input.sign === "string" && Object.hasOwn(signs, input.sign)) options.sign = input.sign as Sign;
  if (typeof input.owedIsNegative === "boolean") options.owedIsNegative = input.owedIsNegative;
  for (const [name, value] of pairs(input.accounts)) {
    const choice = record(value);
    if (id(choice.id)) options.accounts.push([name, { id: choice.id as number }]);
    else if (isAccountKind(choice.kind)) options.accounts.push([name, { kind: choice.kind }]);
    else if (choice.skip === true) options.accounts.push([name, { skip: true }]);
  }
  for (const [name, value] of pairs(input.categories)) {
    if (value === "create" || value === "none" || id(value)) options.categories.push([name, value as CategoryChoice]);
  }
  return options;
}
