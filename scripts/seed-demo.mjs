import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { today } from "../lib/dates.ts";
import { addDefaultCategories } from "../server/categories/defaults.ts";
import { backfillUser } from "../server/classification/backfill.ts";
import { initialize } from "../server/db/migrations.ts";
import { runRecurring } from "../server/recurring/run.ts";
import { seedBalances } from "./demo-balances.mjs";
import { seedGoals } from "./demo-goals.mjs";
import { seedHoldings } from "./demo-holdings.mjs";
import { seedHistory } from "./demo-history.mjs";

const directory = process.env.NESTEGG_DATA_DIR ?? join(process.cwd(), "data");
mkdirSync(directory, { recursive: true });
const path = join(directory, "nestegg.sqlite");
const db = new DatabaseSync(path);

function seedCategories() {
  addDefaultCategories(db, 1);
  // The demo household's own names for two of the defaults.
  const rename = db.prepare("UPDATE categories SET name = ? WHERE user_id = 1 AND system_key = ?");
  rename.run("Dining", "restaurants");
  rename.run("Transport", "auto_transport");
  db.prepare("INSERT INTO categories (user_id, name, position) VALUES (1, 'Other essentials', (SELECT MAX(position) + 1 FROM categories WHERE user_id = 1))").run();
  const ids = Object.fromEntries(db.prepare("SELECT COALESCE(system_key, name) AS key, id FROM categories WHERE user_id = 1").all()
    .map((row) => [row.key, row.id]));
  return ids;
}

try {
  initialize(db);
  db.exec("BEGIN IMMEDIATE");
  try {
    // Default categories alone, as a first start of the app leaves them, do not count as data.
    const { occupied } = db.prepare(`
      SELECT EXISTS(
        SELECT 1 FROM categories WHERE system_key IS NULL UNION ALL
        SELECT 1 FROM accounts UNION ALL
        SELECT 1 FROM budget_months UNION ALL
        SELECT 1 FROM goals
      ) AS occupied
    `).get();
    if (occupied) {
      console.log("Demo database already contains data. It was left as is.");
    } else {
      const ids = seedCategories();
      db.exec(`
        INSERT INTO accounts (id, user_id, name, kind, subtype, class, balance_cents) VALUES
          (1, 1, 'Everyday checking', 'bank', 'checking', 'asset', 485000),
          (2, 1, 'High-yield savings', 'bank', 'savings', 'asset', 1645000),
          (3, 1, 'Rewards card', 'credit_card', 'credit_card', 'liability', 245000),
          (4, 1, 'Manual investment account', 'investment', 'brokerage', 'asset', 600000),
          (8, 1, 'Retirement account', 'investment', 'roth_ira', 'asset', 1200000),
          (9, 1, 'Education account', 'investment', 'college_529', 'asset', 600000),
          (5, 1, 'Maple Court house', 'property', 'primary_home', 'asset', 42500000),
          (6, 1, 'Hatchback', 'vehicle', 'car', 'asset', 1850000),
          (7, 1, 'Home loan', 'loan', 'mortgage', 'liability', 29800000);
        UPDATE accounts SET credit_limit_cents = 800000, due_day = 21 WHERE id = 3;
        UPDATE accounts SET secured_by_account_id = 5, apr_bps = 575, minimum_payment_cents = 185000, due_day = 1 WHERE id = 7;
        INSERT INTO budget_months (user_id, month, expected_income_cents) VALUES (1, '2026-11', 680000);
        INSERT INTO goals (user_id, account_id, name, target_cents, saved_cents, funding_mode) VALUES
          (1, 2, 'Emergency fund', 1500000, 1000000, 'refillable'), (1, 2, 'A week away', 400000, 225000, 'one-time');
      `);
      const limit = db.prepare("INSERT INTO budget_limits (user_id, month, category_id, limit_cents) VALUES (1, '2026-11', ?, ?)");
      for (const [key, cents] of [
        ["housing", 200000], ["groceries", 65000], ["restaurants", 30000], ["shopping", 25000], ["auto_transport", 30000], ["Other essentials", 170000],
      ]) limit.run(ids[key], cents);
      const add = db.prepare(`INSERT INTO transactions (id, date, merchant, original_description, account_id, amount_cents, category_id, category_source, kind, pending, reviewed)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const [id, date, merchant, account, amount, key, kind, pending, reviewed] of [
        [1, "08", "Whole Foods Market", 3, -8642, "groceries", "expense", 0, 0],
        [2, "08", "Neighborhood Coffee", 3, -1250, "restaurants", "expense", 1, 0],
        [3, "07", "Northline Outfitters", 3, -7400, "shopping", "expense", 0, 0],
        [4, "05", "Hearthstone Home Loan", 1, -185000, "mortgage", "expense", 0, 1],
        [5, "04", "Credit card payment", 1, -95000, null, "transfer", 0, 1],
        [6, "01", "Payroll", 1, 340000, null, "income", 0, 1],
        [7, "01", "Metro transit", 3, -3200, "auto_transport", "expense", 0, 1],
        [8, "06", "Market pantry order", 3, -39594, "groceries", "expense", 0, 1],
        [9, "06", "Weekend meals", 3, -23800, "restaurants", "expense", 0, 1],
        [10, "05", "Home goods", 3, -21100, "shopping", "expense", 0, 1],
        [11, "04", "Transit pass", 1, -15000, "auto_transport", "expense", 0, 1],
        [12, "03", "Utilities and insurance", 1, -50000, "Other essentials", "expense", 0, 1],
      ]) {
        add.run(id, "2026-11-" + date, merchant, merchant, account, amount, key ? ids[key] : null, key ? "user" : null, kind, pending, reviewed);
      }
      // November 2026 is exactly the rows above; the history fills the months around it.
      seedHistory(db, ids, today(), "2026-11");
      db.prepare("UPDATE accounts SET balance_as_of = ?").run(today());
      seedBalances(db, today());
      seedGoals(db, ids, today());
      seedHoldings(db, today());
      backfillUser(db, 1);
    }
    db.exec("COMMIT");
    if (!occupied) {
      runRecurring(db, 1, today());
      console.log("Seeded " + path);
    }
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
} finally {
  db.close();
}
