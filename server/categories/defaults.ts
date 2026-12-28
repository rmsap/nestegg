import type { DatabaseSync } from "node:sqlite";
import type { CategoryIconName } from "../../lib/category-icons.ts";

export type CategoryType = "income" | "expense" | "transfer";

type Leaf = readonly [key: string, name: string, icon: CategoryIconName];
type Group = { key: string; name: string; icon: CategoryIconName; type: CategoryType; color: string; children: Leaf[] };

const group = (key: string, name: string, icon: CategoryIconName, type: CategoryType, color: string, children: Leaf[]): Group =>
  ({ key, name, icon, type, color, children });

export const defaultTree: Group[] = [
  group("income", "Income", "income", "income", "#2f8f5b", [
    ["paychecks", "Paychecks", "income"], ["interest", "Interest", "bank"], ["business_income", "Business income", "cash"],
    ["dividends", "Dividends and gains", "savings"], ["reimbursements", "Refunds and reimbursements", "cash"], ["other_income", "Other income", "income"],
  ]),
  group("housing", "Housing", "home", "expense", "#3b6fb6", [
    ["mortgage", "Mortgage", "bank"], ["rent", "Rent", "home"], ["home_improvement", "Home improvement", "repair"],
  ]),
  group("bills", "Bills and utilities", "utilities", "expense", "#8a6d1d", [
    ["gas_electric", "Gas and electric", "utilities"], ["water", "Water", "water"], ["garbage", "Garbage", "waste"],
    ["internet_cable", "Internet and cable", "internet"], ["phone", "Phone", "phone"],
  ]),
  group("food", "Food", "dining", "expense", "#c2641f", [
    ["groceries", "Groceries", "groceries"], ["restaurants", "Restaurants and bars", "dining"], ["coffee", "Coffee shops", "coffee"],
  ]),
  group("auto_transport", "Auto and transport", "car", "expense", "#5b6ac4", [
    ["auto_payment", "Auto payment", "car"], ["fuel", "Fuel", "fuel"], ["auto_maintenance", "Auto maintenance", "repair"],
    ["parking_tolls", "Parking and tolls", "parking"], ["public_transit", "Public transit", "transport"], ["taxi", "Taxi and ride shares", "taxi"],
  ]),
  group("lifestyle", "Travel and lifestyle", "travel", "expense", "#1f8a8a", [
    ["travel", "Travel", "travel"], ["entertainment", "Entertainment", "entertainment"], ["subscriptions", "Subscriptions", "card"],
    ["personal_care", "Personal care", "health"], ["pets", "Pets", "pets"],
  ]),
  group("shopping", "Shopping", "shopping", "expense", "#b04a7a", [
    ["general_shopping", "General shopping", "shopping"], ["clothing", "Clothing", "clothing"],
    ["furniture", "Furniture and housewares", "furniture"], ["electronics", "Electronics", "electronics"],
  ]),
  group("children", "Children", "kids", "expense", "#7a58b8", [["child_care", "Child care", "kids"], ["child_activities", "Child activities", "kids"]]),
  group("education", "Education", "education", "expense", "#4d7c2f", [["tuition", "Tuition", "education"], ["student_loans", "Student loans", "education"]]),
  group("health", "Health", "health", "expense", "#b5443c", [["medical", "Medical", "health"], ["dentist", "Dentist", "health"], ["fitness", "Fitness", "fitness"]]),
  group("financial", "Financial", "bank", "expense", "#56707f", [
    ["loan_repayment", "Loan repayment", "bank"], ["insurance", "Insurance", "insurance"], ["taxes", "Taxes", "taxes"], ["fees", "Fees", "card"],
    ["legal_services", "Financial and legal services", "bank"], ["cash_atm", "Cash and ATM", "cash"],
  ]),
  group("giving", "Giving", "gifts", "expense", "#a3552f", [["charity", "Charity", "charity"], ["gifts", "Gifts", "gifts"]]),
  group("other", "Other", "tag", "expense", "#6b7770", [["checks", "Checks", "tag"], ["misc", "Miscellaneous", "tag"]]),
  group("transfers", "Transfers", "transfer", "transfer", "#4a5a78", [
    ["transfer", "Transfer", "transfer"], ["credit_card_payment", "Credit card payment", "card"],
    ["balance_adjustment", "Balance adjustment", "transfer"], ["buy", "Buy", "savings"], ["sell", "Sell", "cash"],
  ]),
];

export const defaultCategories = defaultTree.flatMap((parent) => [
  { key: parent.key, name: parent.name, icon: parent.icon, type: parent.type, color: parent.color, parent: null as string | null },
  ...parent.children.map(([key, name, icon]) => ({ key, name, icon, type: parent.type, color: parent.color, parent: parent.key as string | null })),
]);

export type SystemKey = string;
export const systemKeys = new Set(defaultCategories.map((category) => category.key));
export const defaultByKey = new Map(defaultCategories.map((category) => [category.key, category]));

type Existing = { id: number; name: string; type: CategoryType; system_key: string | null };

const existing = (db: DatabaseSync, userId: number) =>
  db.prepare("SELECT id, name, type, system_key FROM categories WHERE user_id = ?").all(userId) as Existing[];

/** Defaults that neither their key nor their name accounts for yet. */
export function missingDefaults(db: DatabaseSync, userId: number) {
  const rows = existing(db, userId);
  const keys = new Set(rows.map((row) => row.system_key));
  const names = new Set(rows.map((row) => row.name.toLowerCase()));
  return defaultCategories.filter((category) => !keys.has(category.key) && !names.has(category.name.toLowerCase()));
}

/** Adds only missing names. Runs statements only, so it is safe inside a caller's transaction. */
export function addDefaultCategories(db: DatabaseSync, userId: number) {
  const missing = missingDefaults(db, userId);
  const insert = db.prepare(`INSERT INTO categories (user_id, name, color, parent_id, type, system_key, icon, position)
    VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM categories WHERE user_id = ?))`);
  for (const category of missing) {
    const parent = category.parent === null ? undefined : existing(db, userId).find((row) => row.type === category.type &&
      (row.system_key === category.parent || (row.system_key === null && row.name.toLowerCase() === defaultByKey.get(category.parent!)!.name.toLowerCase())));
    insert.run(userId, category.name, category.color, parent?.id ?? null, category.type, category.key, category.icon, userId);
  }
  return missing.length;
}

/** A user with no categories at all gets the defaults before anything is classified. */
export function ensureCategories(db: DatabaseSync, userId: number) {
  if (!db.prepare("SELECT 1 FROM categories WHERE user_id = ? LIMIT 1").get(userId)) addDefaultCategories(db, userId);
}
