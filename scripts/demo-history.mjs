import { addMonths, daysInMonth } from "../lib/dates.ts";

const MONTHS = 14;
const CHECKING = 1, SAVINGS = 2, CARD = 3, HOME_LOAN = 7;

// Repeatable variation, so two seeds of one day read the same.
function vary(text, spread) {
  let h = 2166136261;
  for (const char of text) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return (h >>> 0) % spread;
}

// day, merchant, account, cents, category key
const FIXED = [
  [1, "Hearthstone Home Loan", CHECKING, -185000, "mortgage"],
  [1, "Northwind Studio Payroll", CHECKING, 340000, "paychecks"],
  [15, "Northwind Studio Payroll", CHECKING, 340000, "paychecks"],
  [3, "Harborline Insurance", CHECKING, -11850, "insurance"],
  [5, "Moonbeam TV", CARD, -1599, "subscriptions"],
  [9, "Tidepool Music", CARD, -1099, "subscriptions"],
  [12, "Ironclad Fitness", CARD, -3900, "fitness"],
  [14, "Signal Peak Mobile", CHECKING, -6500, "phone"],
  [17, "Skyline Internet", CHECKING, -7000, "internet_cable"],
];

// merchants, category key, times a month, low cents, spread
const VARIABLE = [
  [["Greenleaf Market", "Harvest Basket", "Corner Pantry"], "groceries", 5, 3200, 9000],
  [["Copper Kettle Cafe", "Basil & Brine", "Noodle Lantern", "Union Street Pizza"], "restaurants", 4, 1400, 5200],
  [["Lantern Roasters"], "coffee", 3, 450, 500],
  [["Ridgeline Fuel", "Pumpkin Road Gas"], "fuel", 2, 3200, 2600],
  [["Birchwood Goods", "Paperkite Books"], "general_shopping", 2, 1500, 8000],
  [["Tandem Outfitters"], "clothing", 1, 2500, 9000],
  [["Swift Cab", "Tramline Pass"], "public_transit", 2, 800, 2400],
  [["Starlight Cinema", "Velvet Vinyl Records"], "entertainment", 1, 1200, 3500],
];

// Every few months, so later charts have something that moves.
const OCCASIONAL = [
  [3, "Cloudline Airways", CARD, -38600, "travel"],
  [3, "Willow Dental", CHECKING, -14500, "dentist"],
  [4, "Paws and Claws Clinic", CARD, -9200, "pets"],
  [5, "Lumen Home Supply", CARD, -12800, "home_improvement"],
  [6, "River Aid Fund", CHECKING, -5000, "charity"],
];

/** Fictional history ending at `end`, leaving out the month `skip`. */
export function seedHistory(db, ids, end, skip) {
  const insert = db.prepare(`INSERT INTO transactions (date, merchant, original_description, account_id, amount_cents, category_id, category_source, kind, reviewed)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`);
  for (let back = MONTHS - 1; back >= 0; back--) {
    const month = addMonths(end.slice(0, 7), -back);
    if (month === skip) continue;
    const add = (day, merchant, account, cents, key) => {
      const date = `${month}-${String(Math.min(day, daysInMonth(month))).padStart(2, "0")}`;
      if (date > end) return;
      const kind = key === "paychecks" || key === "interest" ? "income" : key === "transfer" || key === "credit_card_payment" ? "transfer" : "expense";
      insert.run(date, merchant, merchant, account, cents, ids[key], "provider", kind);
    };
    for (const row of FIXED) add(...row);
    add(1, "Payment received", HOME_LOAN, 185000, "transfer");
    add(18, "Evergreen Power", CHECKING, -(6200 + vary(month + "power", 7000)), "gas_electric");
    add(20, "Brightwater Utilities", CHECKING, -(3100 + vary(month + "water", 1800)), "water");
    for (const [merchants, key, times, low, spread] of VARIABLE) {
      for (let i = 0; i < times; i++) {
        const seed = `${month}${key}${i}`;
        add(1 + vary(seed, 28), merchants[vary(seed + "who", merchants.length)], CARD, -(low + vary(seed + "much", spread)), key);
      }
    }
    for (const [every, merchant, account, cents, key] of OCCASIONAL) {
      if (vary(merchant, every) === back % every) add(1 + vary(month + merchant, 28), merchant, account, cents, key);
    }
    if (vary(month + "refund", 3) === 0) add(21, "Birchwood Goods", CARD, 1500 + vary(month + "back", 3000), "general_shopping");
    const card = 95000 + vary(month + "card", 40000);
    add(24, "Card payment", CHECKING, -card, "credit_card_payment");
    add(24, "Payment received", CARD, card, "credit_card_payment");
    add(16, "Transfer to savings", CHECKING, -40000, "transfer");
    add(16, "Transfer from checking", SAVINGS, 40000, "transfer");
    add(27, "Interest paid", SAVINGS, 3800 + vary(month + "interest", 700), "interest");
  }
}
