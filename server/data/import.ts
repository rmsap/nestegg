import type { DatabaseSync } from "node:sqlite";
import { classOf, type AccountKind } from "../../lib/accounts.ts";
import { CsvError, parseCsv } from "../../lib/csv.ts";
import { addDays } from "../../lib/dates.ts";
import {
  detectDateFormats, guessColumns, guessKind, guessSign, historyRange, maxImportBytes, maxImportRows, parseDate, parseSigned,
  type CategoryChoice, type Columns, type DateFormat, type ImportOptions, type Sign,
} from "../../lib/import.ts";
import { releasePurchase } from "../goals/spending.ts";
import { classifyTransaction } from "../classification/classify.ts";
import { optimize } from "../db/migrations.ts";
import { recordEvent } from "../events.ts";
import { cleanMerchant, normalizeName } from "../merchants/clean.ts";
import { resolveMerchant } from "../merchants/resolve.ts";
import { refreshRecurring } from "../recurring/run.ts";
import { activeRules, applyRules } from "../rules/apply.ts";
import { keepCurrent, settle } from "../accounts/mutations.ts";
import { tracked, type RuleNames } from "../transactions/changes.ts";
import { byHand, partIds, writeTransaction } from "../transactions/store.ts";

export class ImportError extends Error {}

const LIMITS = { account: 50, category: 300, tag: 200 };
const shown = 100;

export function readFile(text: string) {
  if (Buffer.byteLength(text) > maxImportBytes) throw new ImportError("The file is larger than 10 MB");
  if (text.includes("\u0000") || text.includes("\ufffd")) throw new ImportError("This is not a UTF-8 text file. Save it as CSV (UTF-8) and try again");
  let rows: ReturnType<typeof parseCsv>;
  try {
    rows = parseCsv(text, { maxRows: maxImportRows + 1 });
  } catch (error) {
    if (error instanceof CsvError) throw new ImportError(error.message);
    throw error;
  }
  if (rows.length < 2) throw new ImportError("The file needs a header row and at least one row below it");
  return { header: rows[0].cells.map((cell, index) => cell.trim().slice(0, 60) || `Column ${index + 1}`), rows: rows.slice(1) };
}

type Account = { id: number; name: string; other: string; kind: AccountKind; connection_id: number | null };
type Category = { id: number; name: string; type: string; disabled: number };

export type Row = {
  line: number; date: string; cents: number; account: string; accountId: number | null;
  merchant: string; description: string; category: string; notes: string; tags: string[];
};
type Problem = { line: number; reason: string };

const clip = (text: string, length: number) => text.replace(/\s+/g, " ").trim().slice(0, length);
/** Undoes the guard an export puts in front of text a spreadsheet would read as a formula. */
const unguard = (text: string) => text.replace(/^'(?=[=+\-@])/, "");

const ignored = new Set(["the", "and", "payment", "transfer", "purchase", "online", "store", "debit", "credit", "card", "ach", "pos", "from", "for"]);

/** The forms of a statement line that are compared, worked out once per line. */
function shape(text: string) {
  const name = normalizeName(cleanMerchant(text));
  return { name, word: name.split(" ").find((part) => part.length >= 3 && !ignored.has(part)) };
}

/** Whether two statement lines look like the same merchant. */
function alike(x: ReturnType<typeof shape>, y: ReturnType<typeof shape>) {
  if (!x.name || !y.name) return false;
  if (x.name === y.name || (x.word !== undefined && x.word === y.word)) return true;
  const [short, long] = x.name.length < y.name.length ? [x.name, y.name] : [y.name, x.name];
  return short.length >= 4 && ` ${long} `.includes(` ${short} `);
}

// Bounds the work when a file or ledger repeats one amount on one day thousands of times.
const compared = 50;

/** Each row already there can account for one row of the file. */
function duplicates(db: DatabaseSync, userId: number, rows: Row[]) {
  type Existing = { shapes: ReturnType<typeof shape>[]; used: boolean };
  const found = new Map<string, Existing[]>();
  const ids = [...new Set(rows.flatMap((row) => row.accountId ?? []))];
  const wanted = new Set(rows.map((row) => `${row.accountId}:${row.cents}`));
  for (const row of db.prepare(`SELECT t.account_id, t.amount_cents, COALESCE(t.user_date, t.date) AS date, t.date AS synced,
      COALESCE(m.name, t.merchant) AS merchant, COALESCE(t.original_description, t.merchant) AS description
    FROM transactions t JOIN accounts a ON a.id = t.account_id LEFT JOIN merchants m ON m.id = t.merchant_id AND m.user_id = a.user_id
    WHERE a.user_id = ? AND t.account_id IN (SELECT value FROM json_each(?)) AND t.removed_at IS NULL AND t.split_parent_id IS NULL`)
    .iterate(userId, JSON.stringify(ids))) {
    const key = `${row.account_id}:${row.amount_cents}`;
    if (!wanted.has(key)) continue;
    const item = { shapes: [shape(String(row.merchant)), shape(String(row.description))], used: false };
    for (const date of new Set([String(row.date), String(row.synced)])) {
      const list = found.get(`${key}:${date}`);
      if (list) list.push(item);
      else found.set(`${key}:${date}`, [item]);
    }
  }
  const matched = new Set<Row>();
  // Exact dates claim their row before near ones can take it.
  for (const offsets of [[0], [-1, 1, -2, 2, -3, 3]]) {
    for (const row of rows) {
      if (matched.has(row) || row.accountId === null) continue;
      let mine: ReturnType<typeof shape>[] | undefined;
      for (const offset of offsets) {
        const list = found.get(`${row.accountId}:${row.cents}:${addDays(row.date, offset)}`);
        if (!list) continue;
        mine ??= [shape(row.merchant), shape(row.description)];
        while (list.length && list[0].used) list.shift();
        const candidate = list.slice(0, compared).find((item) => !item.used && mine!.some((one) => item.shapes.some((other) => alike(one, other))));
        if (!candidate) continue;
        candidate.used = true;
        matched.add(row);
        break;
      }
    }
  }
  return matched;
}

function userAccounts(db: DatabaseSync, userId: number) {
  return db.prepare("SELECT id, COALESCE(display_name, name) AS name, name AS other, kind, connection_id FROM accounts WHERE user_id = ? ORDER BY closed_at IS NOT NULL, id")
    .all(userId) as Account[];
}

const userCategories = (db: DatabaseSync, userId: number) =>
  db.prepare("SELECT id, name, type, disabled FROM categories WHERE user_id = ? ORDER BY position, id").all(userId) as Category[];

/** Reads the file under the given options. Writes nothing. */
export function plan(db: DatabaseSync, userId: number, text: string, given: ImportOptions, today: string) {
  const { header, rows: lines } = readFile(text);
  const kind = given.kind;
  const columns: Columns = Object.fromEntries(Object.entries(given.columns ?? guessColumns(kind, header)).filter(([, at]) => at < header.length));
  const sign: Sign = given.sign ?? guessSign(columns);
  const needs: string[] = [];
  const cell = (cells: string[], at: number | undefined) => at === undefined ? "" : (cells[at] ?? "").trim();

  const formats = columns.date === undefined ? [] : detectDateFormats(lines.map((line) => cell(line.cells, columns.date)), today);
  // Two readings that agree on nothing but the order are never guessed between.
  const dateFormat: DateFormat | null = given.dateFormat ?? (formats.length === 1 ? formats[0] : null);
  if (columns.date === undefined) needs.push("Choose the date column");
  else if (!dateFormat) needs.push(formats.length ? "Choose how the dates are written" : "The date column has no dates that can be read");

  if (kind === "balances") {
    if (columns.balance === undefined) needs.push("Choose the balance column");
  } else {
    if (sign === "two_columns" ? columns.moneyOut === undefined || columns.moneyIn === undefined : columns.amount === undefined) {
      needs.push(sign === "two_columns" ? "Choose the money out and money in columns" : "Choose the amount column");
    }
    if (sign === "type_column" && columns.type === undefined) needs.push("Choose the debit or credit column");
    if (columns.merchant === undefined && columns.description === undefined) needs.push("Choose the merchant column");
  }

  const accounts = userAccounts(db, userId);
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const byName = new Map<string, Account>();
  for (const account of accounts) {
    for (const name of [account.name, account.other]) if (!byName.has(name.toLowerCase())) byName.set(name.toLowerCase(), account);
  }
  const counts = (at: number | undefined, limit: number, what: string, length = 80) => {
    const found = new Map<string, number>();
    for (const line of lines) {
      const value = clip(cell(line.cells, at), length);
      if (value) found.set(value, (found.get(value) ?? 0) + 1);
    }
    if (found.size <= limit) return found;
    needs.push(`The ${what} column has more than ${limit} different values`);
    return new Map<string, number>();
  };
  const accountNames = columns.account === undefined ? new Map([["", lines.length]]) : counts(columns.account, LIMITS.account, "account");
  const chosen = new Map(given.accounts);
  const accountList = [...accountNames].map(([name, count]) => {
    let choice = chosen.get(name);
    if (choice && "id" in choice && !byId.has(choice.id)) choice = undefined;
    const match = byName.get(name.toLowerCase());
    choice ??= match ? { id: match.id } : name ? { kind: guessKind(name) } : undefined;
    if (!choice) needs.push("Choose the account these rows belong to");
    return { name, count, choice: choice ?? null };
  });
  const accountOf = new Map(accountList.map((item) => [item.name, item.choice]));

  const categories = userCategories(db, userId);
  const categoryByName = new Map(categories.filter((category) => !category.disabled).map((category) => [category.name.toLowerCase(), category.id]));
  const categoryIds = new Set(categories.map((category) => category.id));
  const pickedCategories = new Map(given.categories);
  const categoryList = [...kind === "transactions" ? counts(columns.category, LIMITS.category, "category", 60) : new Map<string, number>()]
    .filter(([name]) => name.toLowerCase() !== "uncategorized").map(([name, count]) => {
      let choice: CategoryChoice | undefined = pickedCategories.get(name);
      if (typeof choice === "number" && !categoryIds.has(choice)) choice = undefined;
      const match = categoryByName.get(name.toLowerCase());
      // These names mean something of their own and cannot be given to a new category.
      if (choice === "create" && ["income", "transfer"].includes(name.toLowerCase())) choice = "none";
      return { name, count, known: match !== undefined, choice: choice ?? match ?? "none" as CategoryChoice };
    });

  const owedIsNegative = kind === "balances" && (given.owedIsNegative ?? owedLooksNegative());
  function owedLooksNegative() {
    const values = lines.filter((line) => {
      const choice = accountOf.get(clip(cell(line.cells, columns.account), 80));
      if (!choice || "skip" in choice) return false;
      return classOf("id" in choice ? byId.get(choice.id)!.kind : choice.kind) === "liability";
    }).map((line) => parseSigned(cell(line.cells, columns.balance)) ?? 0);
    return values.some((value) => value < 0) && values.every((value) => value <= 0);
  }

  const errors: Problem[] = [];
  const valid: Row[] = [];
  let skipped = 0;
  const tagNames = new Set<string>();
  if (!needs.length) {
    for (const { line, cells } of lines) {
      const fail = (reason: string) => errors.push({ line, reason });
      const account = columns.account === undefined ? "" : clip(cell(cells, columns.account), 80);
      const choice = accountOf.get(account);
      if (!choice) { fail("No account"); continue; }
      if ("skip" in choice) { skipped++; continue; }
      const date = parseDate(cell(cells, columns.date), dateFormat!, today);
      if (!date) { fail("The date cannot be read"); continue; }
      if (!historyRange(date, today)) { fail("The date is before 1950 or after today"); continue; }
      const accountId = "id" in choice ? choice.id : null;
      const row: Row = { line, date, cents: 0, account, accountId, merchant: "", description: "", category: "", notes: "", tags: [] };
      if (kind === "balances") {
        const value = parseSigned(cell(cells, columns.balance));
        if (value === null) { fail("The balance cannot be read"); continue; }
        const existing = accountId === null ? undefined : byId.get(accountId)!;
        if (existing && existing.connection_id !== null && date === today) { fail("Today's balance comes from the bank"); continue; }
        const owed = classOf(existing ? existing.kind : (choice as { kind: AccountKind }).kind) === "liability";
        row.cents = owed && owedIsNegative && value ? -value : value;
        valid.push(row);
        continue;
      }
      const amount = amountOf(cells);
      if (typeof amount === "string") { fail(amount); continue; }
      row.cents = amount;
      const merchant = unguard(clip(cell(cells, columns.merchant), 500));
      const description = unguard(clip(cell(cells, columns.description), 500));
      row.description = description || merchant;
      if (!row.description) { fail("No merchant"); continue; }
      row.merchant = (merchant || cleanMerchant(description)).slice(0, 80);
      row.category = clip(cell(cells, columns.category), 60);
      row.notes = unguard(cell(cells, columns.notes)).slice(0, 500);
      row.tags = [...new Set(unguard(cell(cells, columns.tags)).split(/[;,]/).map((tag) => clip(tag, 40)).filter(Boolean))].slice(0, 10);
      for (const tag of row.tags) tagNames.add(tag.toLowerCase());
      valid.push(row);
    }
  }
  if (tagNames.size > LIMITS.tag) needs.push(`The tags column has more than ${LIMITS.tag} different tags`);

  function amountOf(cells: string[]): number | string {
    let cents: number | null;
    if (sign === "two_columns") {
      const read = (at: number | undefined) => cell(cells, at) ? parseSigned(cell(cells, at)) : 0;
      const out = read(columns.moneyOut), money = read(columns.moneyIn);
      if (out === null || money === null) return "The amount cannot be read";
      if (out && money) return "Both money out and money in are filled";
      cents = out ? -Math.abs(out) : Math.abs(money);
    } else {
      cents = parseSigned(cell(cells, columns.amount));
      if (cents === null) return "The amount cannot be read";
      if (sign === "positive_out") cents = -cents;
      else if (sign === "type_column") {
        const type = cell(cells, columns.type).toLowerCase();
        if (/debit|expense|withdrawal|^out/.test(type)) cents = -Math.abs(cents);
        else if (/credit|income|deposit|^in/.test(type)) cents = Math.abs(cents);
        else return "Not marked as debit or credit";
      }
    }
    return cents ? cents : "The amount is zero";
  }

  let matched = new Set<Row>();
  if (kind === "transactions") matched = duplicates(db, userId, valid);
  else {
    // The last value for a date wins within the file; a value already recorded is left as it is.
    const last = new Map(valid.map((row) => [`${row.accountId ?? row.account}:${row.date}`, row]));
    const have = db.prepare(`SELECT 1 FROM balance_snapshots s JOIN accounts a ON a.id = s.account_id
      WHERE a.user_id = ? AND s.account_id = ? AND s.date = ?`);
    for (const row of valid) {
      if (last.get(`${row.accountId ?? row.account}:${row.date}`) !== row ||
        (row.accountId !== null && have.get(userId, row.accountId, row.date))) matched.add(row);
    }
  }
  const includeDuplicates = kind === "transactions" && given.includeDuplicates;
  const ready = includeDuplicates ? valid : valid.filter((row) => !matched.has(row));

  return {
    header, total: lines.length, needs: [...new Set(needs)], formats, errors, ready, duplicates: valid.filter((row) => matched.has(row)), skipped,
    accounts: accountList, categories: categoryList,
    options: { kind, columns, sign, dateFormat, includeDuplicates, owedIsNegative } satisfies Partial<ImportOptions>,
  };
}

/** What the import screen shows: the reading of the file and a sample of what it would do. */
export function preview(db: DatabaseSync, userId: number, text: string, options: ImportOptions, today: string) {
  const found = plan(db, userId, text, options, today);
  const accounts = userAccounts(db, userId);
  const names = new Map(accounts.map((account) => [account.id, account.name]));
  const view = (row: Row) => ({
    line: row.line, date: row.date, cents: row.cents, merchant: row.merchant, category: row.category,
    account: row.accountId === null ? row.account || "New account" : names.get(row.accountId) ?? row.account,
  });
  return {
    header: found.header, total: found.total, needs: found.needs, formats: found.formats, options: found.options, skipped: found.skipped,
    accounts: found.accounts, categories: found.categories,
    counts: { ready: found.ready.length, duplicates: found.duplicates.length, errors: found.errors.length },
    sample: found.ready.slice(0, 10).map(view),
    duplicates: found.duplicates.slice(0, shown).map(view),
    errors: found.errors.slice(0, shown),
    choices: {
      accounts: accounts.map(({ id, name }) => ({ id, name })),
      categories: userCategories(db, userId).filter((category) => !category.disabled).map(({ id, name }) => ({ id, name })),
    },
  };
}

export type Preview = ReturnType<typeof preview>;

type Created = { accounts: number[]; categories: number[]; tags: number[] };

const fileLabel = (name: string) => name.replace(/[\u0000-\u001f\u007f]/g, "").split(/[\\/]/).pop()!.trim().slice(0, 120) || "file.csv";

/** Writes the whole file or none of it. */
export function commit(db: DatabaseSync, userId: number, text: string, fileName: string, options: ImportOptions, today: string, now = new Date()) {
  const result = writeTransaction(db, () => {
    const found = plan(db, userId, text, options, today);
    if (found.needs.length) throw new ImportError(found.needs[0]);
    if (!found.ready.length) throw new ImportError("There is nothing to import");
    const created: Created = { accounts: [], categories: [], tags: [] };
    const importId = Number(db.prepare(`INSERT INTO imports (user_id, kind, file_name, row_count, created, created_at)
      VALUES (?, ?, ?, ?, '{}', ?) RETURNING id`).get(userId, options.kind, fileLabel(fileName), found.ready.length, now.toISOString())?.id);

    const accountIds = new Map<string, number>();
    for (const { name, choice } of found.accounts) {
      if (!choice || "skip" in choice || !found.ready.some((row) => row.account === name)) continue;
      if ("id" in choice) accountIds.set(name, choice.id);
      else {
        const id = Number(db.prepare(`INSERT INTO accounts (user_id, name, kind, class, currency)
          SELECT id, ?, ?, ?, currency FROM users WHERE id = ? RETURNING id`)
          .get(name || "Imported account", choice.kind, classOf(choice.kind), userId)?.id);
        accountIds.set(name, id);
        created.accounts.push(id);
      }
    }

    if (options.kind === "balances") writeBalances(db, userId, importId, found.ready, accountIds, today);
    else writeTransactions(db, userId, importId, found, accountIds, created, now);

    db.prepare("UPDATE imports SET created = ? WHERE id = ? AND user_id = ?").run(JSON.stringify(created), importId, userId);
    recordEvent(db, {
      severity: "info", type: "data.imported", actor: "owner", userId, message: "History imported",
      detail: { kind: options.kind, rows: found.ready.length },
    });
    return { id: importId, rows: found.ready.length, duplicates: options.includeDuplicates ? 0 : found.duplicates.length, errors: found.errors.length };
  });
  optimize(db);
  refreshRecurring(db, userId, today);
  return result;
}

function writeBalances(db: DatabaseSync, userId: number, importId: number, rows: Row[], accountIds: Map<string, number>, today: string) {
  const owned = db.prepare("SELECT id, kind, connection_id, balance_cents, balance_as_of, closed_at FROM accounts WHERE id = ? AND user_id = ?");
  const insert = db.prepare("INSERT INTO balance_snapshots (account_id, date, balance_cents, source, import_id) VALUES (?, ?, ?, 'manual', ?)");
  const accounts = new Map([...new Set(accountIds.values())].map((id) => [id, owned.get(id, userId) as Parameters<typeof settle>[2]]));
  for (const account of accounts.values()) if (account.connection_id === null) keepCurrent(db, account, today);
  const have = db.prepare("SELECT 1 FROM balance_snapshots WHERE account_id = ? AND date = ?");
  for (const row of rows) {
    const id = accountIds.get(row.account)!;
    // keepCurrent may have just recorded this very date.
    if (!have.get(id, row.date)) insert.run(id, row.date, row.cents, importId);
  }
  for (const account of accounts.values()) if (account.connection_id === null) settle(db, userId, account);
}

function writeTransactions(db: DatabaseSync, userId: number, importId: number, found: ReturnType<typeof plan>,
  accountIds: Map<string, number>, created: Created, now: Date) {
  const types = new Map(userCategories(db, userId).map((category) => [category.id, category.type]));
  const categoryIds = new Map<string, number>();
  for (const { name, choice } of found.categories) {
    const using = found.ready.filter((row) => row.category === name);
    if (choice === "none" || !using.length) continue;
    if (typeof choice === "number") {
      categoryIds.set(name, choice);
      continue;
    }
    const existing = db.prepare("SELECT id FROM categories WHERE user_id = ? AND name = ?").get(userId, name);
    if (existing) {
      categoryIds.set(name, Number(existing.id));
      continue;
    }
    const type = using.filter((row) => row.cents > 0).length * 2 > using.length ? "income" : "expense";
    const id = Number(db.prepare(`INSERT INTO categories (user_id, name, type, position)
      VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM categories WHERE user_id = ?)) RETURNING id`).get(userId, name, type, userId)?.id);
    types.set(id, type);
    categoryIds.set(name, id);
    created.categories.push(id);
  }

  const tagIds = new Map(db.prepare("SELECT id, name FROM tags WHERE user_id = ?").all(userId).map((tag) => [String(tag.name).toLowerCase(), Number(tag.id)]));
  const tagId = (name: string) => {
    let id = tagIds.get(name.toLowerCase());
    if (id === undefined) {
      // Names that differ only in accented case are one tag to the database.
      const old = db.prepare("SELECT id FROM tags WHERE user_id = ? AND name = ?").get(userId, name);
      id = Number(old?.id ?? db.prepare("INSERT INTO tags (user_id, name, color) VALUES (?, ?, '#2f7d5b') RETURNING id").get(userId, name)?.id);
      if (!old) created.tags.push(id);
      tagIds.set(name.toLowerCase(), id);
    }
    return id;
  };

  const insert = db.prepare(`INSERT INTO transactions (date, merchant, original_description, account_id, amount_cents, kind, category_id,
      category_source, memo, reviewed, source, user_fields, import_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'import', ?, ?) RETURNING id`);
  const merchant = db.prepare("UPDATE transactions SET merchant_id = ? WHERE id = ?");
  const tag = db.prepare("INSERT INTO transaction_tags (transaction_id, tag_id) VALUES (?, ?) ON CONFLICT DO NOTHING");
  const rules = activeRules(db, userId);
  // Oldest first, so ids run in the order the money moved.
  for (const row of [...found.ready].sort((a, b) => a.date.localeCompare(b.date) || a.line - b.line)) {
    const category = categoryIds.get(row.category) ?? null;
    const kind = category !== null && types.get(category) === "transfer" ? "transfer" : row.cents > 0 ? "income" : "expense";
    const id = Number(insert.get(row.date, row.merchant, row.description, accountIds.get(row.account)!, row.cents, kind, category,
      category === null ? null : "user", row.notes || null, (row.notes ? byHand.memo : 0) | (row.tags.length ? byHand.tags : 0), importId)?.id);
    merchant.run(resolveMerchant(db, userId, { description: row.description, counterparty: row.merchant }), id);
    for (const name of row.tags) tag.run(id, tagId(name));
    if (category === null) classifyTransaction(db, userId, id);
    if (rules.length) {
      const names: RuleNames = new Map();
      tracked(db, userId, [id], "rule", () => applyRules(db, userId, rules, id, { names, now })?.split?.(), now, names);
    }
  }
}

export type ImportRecord = { id: number; kind: "transactions" | "balances"; file_name: string; row_count: number; created_at: string };

export const listImports = (db: DatabaseSync, userId: number) =>
  db.prepare("SELECT id, kind, file_name, row_count, created_at FROM imports WHERE user_id = ? ORDER BY id DESC")
    .all(userId).map((row) => ({ ...row })) as ImportRecord[];

/** Takes away what one import added, with any edits made to those rows since. */
export function undoImport(db: DatabaseSync, userId: number, id: number, today: string) {
  writeTransaction(db, () => {
    const found = db.prepare("SELECT created FROM imports WHERE id = ? AND user_id = ?").get(id, userId);
    if (!found) throw new ImportError("That import is no longer there");
    const created = JSON.parse(String(found.created)) as Partial<Created>;

    const rows = db.prepare("SELECT t.id FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.import_id = ? AND a.user_id = ?")
      .all(id, userId).map((row) => Number(row.id));
    for (const row of rows) for (const item of [row, ...partIds(db, row)]) releasePurchase(db, userId, item);
    db.prepare(`UPDATE recurring_occurrences SET state = 'expected', manual = 0 WHERE transaction_id IN (SELECT id FROM transactions WHERE import_id = ?)`).run(id);
    db.prepare("DELETE FROM transactions WHERE import_id = ?").run(id);

    const affected = db.prepare(`SELECT DISTINCT a.id, a.kind, a.connection_id, a.balance_cents, a.balance_as_of, a.closed_at
      FROM balance_snapshots s JOIN accounts a ON a.id = s.account_id WHERE s.import_id = ? AND a.user_id = ?`).all(id, userId);
    db.prepare("DELETE FROM balance_snapshots WHERE import_id = ?").run(id);
    for (const account of affected as Parameters<typeof settle>[2][]) {
      if (account.connection_id !== null) continue;
      if (db.prepare("SELECT 1 FROM balance_snapshots WHERE account_id = ?").get(account.id)) settle(db, userId, account);
      else db.prepare("UPDATE accounts SET balance_cents = NULL, balance_as_of = NULL WHERE id = ? AND user_id = ?").run(account.id, userId);
    }

    // What the import made goes too, unless something else has come to use it.
    for (const account of created.accounts ?? []) {
      db.prepare(`DELETE FROM accounts WHERE id = $id AND user_id = $user
        AND NOT EXISTS (SELECT 1 FROM transactions WHERE account_id = $id)
        AND NOT EXISTS (SELECT 1 FROM balance_snapshots WHERE account_id = $id)
        AND NOT EXISTS (SELECT 1 FROM goals WHERE account_id = $id)`).run({ $id: account, $user: userId });
    }
    for (const category of created.categories ?? []) {
      db.prepare(`DELETE FROM categories WHERE id = $id AND user_id = $user
        AND NOT EXISTS (SELECT 1 FROM transactions WHERE category_id = $id)
        AND NOT EXISTS (SELECT 1 FROM categories WHERE parent_id = $id)
        AND NOT EXISTS (SELECT 1 FROM budget_limits WHERE category_id = $id)`).run({ $id: category, $user: userId });
    }
    for (const tag of created.tags ?? []) {
      db.prepare("DELETE FROM tags WHERE id = $id AND user_id = $user AND NOT EXISTS (SELECT 1 FROM transaction_tags WHERE tag_id = $id)")
        .run({ $id: tag, $user: userId });
    }
    db.prepare("DELETE FROM imports WHERE id = ? AND user_id = ?").run(id, userId);
    recordEvent(db, { severity: "notice", type: "data.import_undone", actor: "owner", userId, message: "Import undone" });
  });
  refreshRecurring(db, userId, today);
}
