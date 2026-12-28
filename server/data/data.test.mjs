import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { parseCsv } from "../../lib/csv.ts";
import { detectDateFormats, parseDate, parseSigned, readOptions } from "../../lib/import.ts";
import { emptyFilter, parseFilter } from "../../lib/transaction-filters.ts";
import { valueHistory } from "../accounts/queries.ts";
import { createAccount, setValue } from "../accounts/mutations.ts";
import { checkErase } from "../auth/sign-in.ts";
import { createSession } from "../auth/sessions.ts";
import { initialize } from "../db/migrations.ts";
import { saveRule } from "../rules/apply.ts";
import { addTransaction } from "../transactions/mutations.ts";
import { createUser, deleteUser, eraseData } from "../users/users.ts";
import { archive, archived, balancesCsv, notArchived, transactionsCsv } from "./export.ts";
import { commit, listImports, preview, undoImport } from "./import.ts";

const today = "2026-11-15";
const password = "correct horse battery";

function world(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  const a = createUser(db, { username: "alpha", password });
  const b = createUser(db, { username: "bravo", password });
  const account = (user, name, kind = "bank") => createAccount(db, user, { name, kind, valueCents: 100_000 }, today);
  return { db, a, b, checking: account(a, "Checking"), other: account(b, "Bravo vault") };
}

const add = (db, user, accountId, date, merchant, amountCents) => addTransaction(db, user,
  { accountId, date, merchant, amountCents, categoryId: null, memo: null, tagIds: [], adjust: false }, today);

const options = (extra = {}) => readOptions(JSON.stringify({ kind: "transactions", ...extra }));
const number = (db, sql, ...args) => Number(db.prepare(sql).get(...args).n);
const all = (chunks) => [...chunks].join("");

test("CSV reading follows RFC 4180", () => {
  const rows = parseCsv('\ufeffa,b,c\r\n"1,5","say ""hi""","two\nlines"\n\n x ,,"" \r3,4,5');
  assert.deepEqual(rows.map((row) => row.cells), [["a", "b", "c"], ["1,5", 'say "hi"', "two\nlines"], [" x ", "", " "], ["3", "4", "5"]]);
  assert.deepEqual(rows.map((row) => row.line), [1, 2, 5, 6]);
  assert.deepEqual(parseCsv('a,b\n5" pipe,1').at(-1).cells, ['5" pipe', "1"]);
  assert.throws(() => parseCsv('a,b\n"open,1'), /never closed/);
  assert.throws(() => parseCsv("a\n1\n2", { maxRows: 2 }), /more than 1 rows/);
  assert.throws(() => parseCsv("a,b,c", { maxColumns: 2 }), /columns/);
});

test("amounts and dates are read exactly or not at all", () => {
  for (const [text, cents] of [["1,234.50", 123450], ["-$3", -300], ["($12.05)", -1205], ["$-0.07", -7], ["+.5", 50], ["10.000", 1000], ["-", null],
    ["1.005", null], ["12,34", null], ["1e3", null], ["abc", null], ["", null], ["999999999999", null]]) {
    assert.equal(parseSigned(text), cents, text);
  }
  assert.equal(parseDate("2/3/26", "mdy", today), "2026-02-03");
  assert.equal(parseDate("2/3/97", "mdy", today), "1997-02-03");
  assert.equal(parseDate("31/01/2026", "dmy", today), "2026-01-31");
  assert.equal(parseDate("2026-02-30", "ymd", today), null);
  assert.equal(parseDate("2026-01-05T10:00:00Z", "ymd", today), "2026-01-05");
  assert.deepEqual(detectDateFormats(["01/02/2026", "03/04/2026"], today), ["mdy", "dmy"]);
  assert.deepEqual(detectDateFormats(["01/02/2026", "03/14/2026"], today), ["mdy"]);
});

test("options from the browser are read by hand", () => {
  const read = readOptions(JSON.stringify({ kind: "x", columns: { date: 0, nope: 1, amount: -1 }, sign: "no", accounts: [["a", { id: "1" }], 5], categories: [["__proto__", "create"]] }));
  assert.deepEqual(read.columns, { date: 0 });
  assert.deepEqual([read.kind, read.accounts, read.categories], ["transactions", [], [["__proto__", "create"]]]);
  assert.equal(readOptions("not json").kind, "transactions");
});

const file = [
  "Date,Merchant,Category,Account,Amount,Tags,Notes",
  "2026-03-01,Corner Grocer,Groceries,Checking,-45.10,Weekly; Tax,first",
  "2026-03-02,Paycheck Co,Side gig,Checking,500.00,,",
  "2026-03-03,<script>alert(1)</script>,Side gig,Old Card,-9.99,,",
  "2026-13-03,Bad date,,Checking,-1,,",
  "2026-03-04,No amount,,Checking,,,",
  "2031-01-01,Future,,Checking,-1,,",
].join("\n");

test("an import previews, writes everything at once and can be undone", (t) => {
  const { db, a, checking } = world(t);
  const found = preview(db, a, file, options(), today);
  assert.deepEqual(found.needs, []);
  assert.deepEqual(found.counts, { ready: 3, duplicates: 0, errors: 3 });
  assert.deepEqual(found.accounts.map(({ name, choice }) => [name, choice]), [["Checking", { id: checking }], ["Old Card", { kind: "credit_card" }]]);
  assert.deepEqual(found.categories.map(({ name, known }) => [name, known]), [["Groceries", true], ["Side gig", false]]);
  assert.equal(number(db, "SELECT COUNT(*) AS n FROM imports"), 0);

  const counts = () => ["accounts", "categories", "tags", "transactions", "balance_snapshots"].map((table) => number(db, `SELECT COUNT(*) AS n FROM ${table}`));
  const before = counts();
  const result = commit(db, a, file, "../../history.csv", options({ categories: [["Side gig", "create"]] }), today);
  assert.equal(result.rows, 3);
  assert.deepEqual(listImports(db, a).map(({ file_name, row_count }) => [file_name, row_count]), [["history.csv", 3]]);
  const rows = db.prepare("SELECT date, merchant, category_name, account_name, amount_cents, source, reviewed FROM ledger WHERE user_id = ? ORDER BY date").all(a);
  assert.deepEqual(rows.map((row) => Object.values(row)), [
    ["2026-03-01", "Corner Grocer", "Groceries", "Checking", -4510, "import", 1],
    ["2026-03-02", "Paycheck Co", "Side gig", "Checking", 50000, "import", 1],
    ["2026-03-03", "<script>alert(1)</script>", "Side gig", "Old Card", -999, "import", 1],
  ]);
  // Importing history never moves a balance.
  assert.equal(number(db, "SELECT balance_cents AS n FROM accounts WHERE id = ?", checking), 100_000);

  assert.deepEqual(preview(db, a, file, options(), today).counts, { ready: 0, duplicates: 3, errors: 3 });
  assert.throws(() => commit(db, a, file, "again.csv", options(), today), /nothing to import/);

  undoImport(db, a, result.id, today);
  assert.deepEqual(counts(), before);
  assert.equal(listImports(db, a).length, 0);
});

test("likely duplicates match on account, amount, nearby date and merchant, one for one", (t) => {
  const { db, a, checking } = world(t);
  add(db, a, checking, "2026-03-05", "Blue Bottle", -500);
  const text = ["Date,Merchant,Amount", "2026-03-02,BLUE BOTTLE #221,-5.00", "2026-03-08,Blue Bottle,-5.00", "2026-03-05,Blue Bottle,-5.00",
    "2026-03-05,Hardware Store,-5.00", "2026-03-09,Blue Bottle,-5.00"].join("\n");
  const into = options({ accounts: [["", { id: checking }]] });
  const found = preview(db, a, text, into, today);
  assert.deepEqual(found.duplicates.map((row) => row.line), [4]);
  assert.equal(found.counts.ready, 4);
  assert.equal(preview(db, a, text, { ...into, includeDuplicates: true }, today).counts.ready, 5);
});

test("an ambiguous date order, a missing column and an unchosen account are asked for", (t) => {
  const { db, a, checking } = world(t);
  const text = "When,Who,Debit,Credit\n01/02/2026,Kiosk,3.50,\n03/04/2026,Refund,,2.00";
  assert.deepEqual(preview(db, a, text, options(), today).needs, ["Choose the date column", "Choose the merchant column", "Choose the account these rows belong to"]);
  const picked = { columns: { date: 0, merchant: 1, moneyOut: 2, moneyIn: 3 }, sign: "two_columns", accounts: [["", { id: checking }]] };
  assert.deepEqual(preview(db, a, text, options(picked), today).needs, ["Choose how the dates are written"]);
  assert.throws(() => commit(db, a, text, "x.csv", options(picked), today), /how the dates/);
  const found = preview(db, a, text, options({ ...picked, dateFormat: "dmy" }), today);
  assert.deepEqual(found.sample.map(({ date, cents }) => [date, cents]), [["2026-02-01", -350], ["2026-04-03", 200]]);

  const typed = "Date,Merchant,Amount,Type\n2026-01-02,Kiosk,3.50,debit\n2026-01-03,Pay,4.00,CREDIT";
  const signed = preview(db, a, typed, options({ sign: "type_column", accounts: [["", { id: checking }]] }), today);
  assert.deepEqual(signed.sample.map((row) => row.cents), [-350, 400]);
  const flipped = preview(db, a, typed, options({ sign: "positive_out", accounts: [["", { id: checking }]] }), today);
  assert.deepEqual(flipped.sample.map((row) => row.cents), [-350, -400]);
});

test("another user's account or category cannot be imported into, or their import undone", (t) => {
  const { db, a, b, other } = world(t);
  const theirs = number(db, "SELECT id AS n FROM categories WHERE user_id = ? ORDER BY id LIMIT 1", b);
  const text = "Date,Merchant,Category,Amount\n2026-01-02,Kiosk,Mystery,-1";
  const found = preview(db, a, text, options({ accounts: [["", { id: other }]], categories: [["Mystery", theirs]] }), today);
  assert.deepEqual(found.needs, ["Choose the account these rows belong to"]);
  assert.equal(found.categories[0].choice, "none");
  assert.ok(!JSON.stringify(found).includes("Bravo"));
  const mine = commit(db, b, text, "b.csv", options({ accounts: [["", { id: other }]] }), today);
  assert.throws(() => undoImport(db, a, mine.id, today), /no longer there/);
  assert.deepEqual(listImports(db, a), []);
  assert.equal(number(db, "SELECT COUNT(*) AS n FROM transactions"), 1);
});

test("rules apply to imported rows and a category from the file holds", (t) => {
  const { db, a, checking } = world(t);
  const category = (name) => number(db, "SELECT id AS n FROM categories WHERE user_id = ? AND name = ?", a, name);
  saveRule(db, a, null, { merchant: [{ op: "contains", value: "kiosk" }] }, { category: category("Groceries"), memo: "snack" }, { apply: false, overwrite: false });
  commit(db, a, "Date,Merchant,Category,Amount\n2026-01-02,Kiosk,,-1\n2026-01-03,Kiosk,Restaurants and bars,-2", "r.csv",
    options({ accounts: [["", { id: checking }]] }), today);
  const rows = db.prepare("SELECT category_name, memo FROM ledger WHERE user_id = ? ORDER BY date").all(a).map((row) => Object.values(row));
  assert.deepEqual(rows[0], ["Groceries", "snack"]);
  assert.equal(rows[1][0], "Restaurants and bars");
});

test("balance history goes into snapshots, keeps what is there and can be undone", (t) => {
  const { db, a, checking } = world(t);
  setValue(db, a, checking, { date: "2026-01-31", valueCents: 7000 }, today);
  const text = "Date,Balance,Account\n2025-12-31,50.00,Checking\n2026-01-31,99.00,Checking\n2025-12-31,-1200.00,Car Loan\n2026-01-31,-1100.00,Car Loan";
  const read = preview(db, a, text, options({ kind: "balances" }), today);
  assert.equal(read.options.owedIsNegative, true);
  assert.deepEqual(read.counts, { ready: 3, duplicates: 1, errors: 0 });
  const result = commit(db, a, text, "balances.csv", options({ kind: "balances" }), today);
  assert.deepEqual(valueHistory(db, a, checking).map((row) => [row.date, row.balance_cents]),
    [[today, 100_000], ["2026-01-31", 7000], ["2025-12-31", 5000]]);
  const loan = number(db, "SELECT id AS n FROM accounts WHERE name = 'Car Loan'");
  assert.equal(number(db, "SELECT balance_cents AS n FROM accounts WHERE id = ?", loan), 110_000);
  undoImport(db, a, result.id, today);
  assert.equal(number(db, "SELECT COUNT(*) AS n FROM accounts WHERE id = ?", loan), 0);
  assert.equal(valueHistory(db, a, checking).length, 2);
  assert.equal(number(db, "SELECT balance_cents AS n FROM accounts WHERE id = ?", checking), 100_000);
});

test("every table is either in the archive or left out on purpose, column by column", (t) => {
  const { db } = world(t);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((row) => row.name);
  assert.deepEqual(tables.sort(), [...Object.keys(archived), ...notArchived].sort());
  for (const [table, { columns, omitted = "" }] of Object.entries(archived)) {
    const actual = db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name).sort();
    assert.deepEqual(`${columns} ${omitted}`.split(" ").filter(Boolean).sort(), actual, table);
  }
});

test("exports hold only the user's own records and no secrets", (t) => {
  const { db, a, b, checking, other } = world(t);
  add(db, a, checking, "2026-03-01", "=HYPERLINK(1)", -125);
  add(db, b, other, "2026-03-01", "Bravo Kites", -900);
  createSession(db, a, "Laptop");
  db.prepare("INSERT INTO connections (user_id, provider, label, credential_encrypted) VALUES (?, 'demo', 'Bank', 'CIPHERTEXT')").run(a);
  db.prepare("INSERT INTO user_providers (user_id, provider, settings_encrypted, sync_interval_minutes) VALUES (?, 'demo', 'SETTINGS', 60)").run(a);

  const text = all(archive(db, a));
  const parsed = JSON.parse(text);
  assert.equal(parsed.tables.transactions.length, 1);
  assert.equal(parsed.tables.users.length, 1);
  assert.equal(parsed.tables.connections[0].label, "Bank");
  const hashes = db.prepare("SELECT password_hash FROM users WHERE password_hash IS NOT NULL UNION SELECT token_hash FROM sessions").all().map((row) => Object.values(row)[0]);
  for (const secret of [...hashes, "CIPHERTEXT", "SETTINGS", "Bravo", "password_hash", "token_hash"]) assert.ok(!text.includes(secret), secret);

  const ledger = all(transactionsCsv(db, a, emptyFilter(), today));
  assert.match(ledger, /,'=HYPERLINK\(1\),/);
  assert.ok(ledger.includes("-1.25") && !ledger.includes("Bravo"), ledger);
  assert.equal(all(transactionsCsv(db, a, parseFilter("min=2"), today)).trim().split("\r\n").length, 1);
  const balances = all(balancesCsv(db, a));
  assert.ok(balances.includes("Checking,2026-11-15,1000.00,asset,manual") && !balances.includes("Bravo"));
});

test("a large export comes out whole", (t) => {
  const { db, a, checking } = world(t);
  const insert = db.prepare("INSERT INTO transactions (date, merchant, account_id, amount_cents, kind) VALUES (?, 'Shop', ?, -1, 'expense')");
  for (let i = 0; i < 2345; i++) insert.run(`2026-0${1 + (i % 9)}-10`, checking);
  assert.equal(all(transactionsCsv(db, a, emptyFilter(), today)).trim().split("\r\n").length, 2346);
  assert.equal(JSON.parse(all(archive(db, a))).tables.transactions.length, 2345);
});

test("an exported ledger can be imported again as the same rows", (t) => {
  const { db, a, b, checking, other } = world(t);
  add(db, a, checking, "2026-03-01", "=Odd name", -125);
  add(db, a, checking, "2026-03-02", 'Comma, "quoted"', 4000);
  const text = all(transactionsCsv(db, a, emptyFilter(), today));
  commit(db, b, text, "moved.csv", options({ accounts: [["Checking", { id: other }]] }), today);
  const rows = db.prepare("SELECT merchant, amount_cents FROM ledger WHERE user_id = ? ORDER BY date").all(b).map((row) => Object.values(row));
  assert.deepEqual(rows, [["=Odd name", -125], ['Comma, "quoted"', 4000]]);
});

test("deleting all data needs the word and the password, and leaves a fresh user", (t) => {
  const { db, a, b, checking, other } = world(t);
  add(db, a, checking, "2026-03-01", "Shop", -125);
  add(db, b, other, "2026-03-01", "Bravo Kites", -900);
  commit(db, a, "Date,Merchant,Amount\n2026-01-02,Kiosk,-1", "x.csv", options({ accounts: [["", { id: checking }]] }), today);
  createSession(db, a, "Laptop");
  assert.throws(() => checkErase(db, a, { confirm: "yes", password }), /Type delete/);
  assert.throws(() => checkErase(db, a, { confirm: "delete", password: "wrong" }), /not correct/);
  checkErase(db, a, { confirm: " Delete ", password });
  eraseData(db, a);
  for (const table of ["accounts", "merchants", "imports"]) assert.equal(number(db, `SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, a), 0, table);
  assert.equal(number(db, "SELECT COUNT(*) AS n FROM transactions"), 1);
  assert.equal(number(db, "SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", a), 1);
  assert.ok(number(db, "SELECT COUNT(*) AS n FROM categories WHERE user_id = ?", a) > 10);
  assert.equal(number(db, "SELECT COUNT(*) AS n FROM users WHERE username IS NOT NULL"), 2);
  deleteUser(db, b);
  assert.equal(number(db, "SELECT COUNT(*) AS n FROM transactions"), 0);
});

test("a long file is imported in one go, found again as duplicates, and one row too many is refused", (t) => {
  const { db, a, checking } = world(t);
  const lines = ["Date,Merchant,Amount"];
  for (let i = 0; i < 5000; i++) {
    lines.push(`${new Date(Date.UTC(2020, 0, 1) + (i % 2000) * 86_400_000).toISOString().slice(0, 10)},Shop ${i % 300},-${1 + (i % 7)}.00`);
  }
  const text = lines.join("\n"), into = options({ accounts: [["", { id: checking }]] });
  let started = performance.now();
  assert.equal(commit(db, a, text, "big.csv", into, today).rows, 5000);
  t.diagnostic(`import 5,000 rows: ${Math.round(performance.now() - started)} ms`);
  started = performance.now();
  assert.deepEqual(preview(db, a, text, into, today).counts, { ready: 0, duplicates: 5000, errors: 0 });
  t.diagnostic(`preview against them: ${Math.round(performance.now() - started)} ms`);
  assert.throws(() => preview(db, a, "Date,Merchant,Amount\n" + "2020-01-01,x,-1\n".repeat(50_001), into, today), /more than 50,000 rows/);
});
