import { addDays, addMonths } from "../lib/dates.ts";

const RETIREMENT = 8, EDUCATION = 9;

/**
 * Fictional goals: history for the two saved-money goals, and two recurring goals that count money arriving.
 * Nothing is added to the current month, which the seed leaves as the household's to do.
 */
export function seedGoals(db, ids, today) {
  const month = today.slice(0, 7), year = Number(today.slice(0, 4));

  const entry = db.prepare("INSERT INTO goal_entries (goal_id, date, amount_cents, source) VALUES (?, ?, ?, 'automatic')");
  for (const goal of db.prepare("SELECT id, saved_cents FROM goals").all()) {
    const share = Math.floor(goal.saved_cents / 5);
    for (let back = 4; back >= 0; back--) entry.run(goal.id, addMonths(month, -back) + "-01", back ? share : goal.saved_cents - share * 4);
  }
  db.prepare("UPDATE goals SET target_date = ?, monthly_cents = 50000, icon = 'savings', position = id WHERE name = 'Emergency fund'")
    .run(addMonths(month, 10) + "-01");
  db.prepare("UPDATE goals SET target_date = ?, icon = 'travel', position = id WHERE name = 'A week away'").run(addMonths(month, 6) + "-01");

  const add = db.prepare(`INSERT INTO transactions (date, merchant, original_description, account_id, amount_cents, category_id, category_source, kind, reviewed)
    VALUES (?, ?, ?, ?, ?, ?, 'provider', 'transfer', 1)`);
  const arrive = (account, date, cents) => Number(add.run(date, "Contribution transfer", "Contribution transfer", account, cents, ids.transfer).lastInsertRowid);
  const goal = db.prepare(`INSERT INTO recurring_goals (user_id, name, icon, schedule, start_period, source, account_id, source_label, position)
    VALUES (1, ?, ?, ?, ?, 'account', ?, ?, ?) RETURNING id`);
  const amount = db.prepare("INSERT INTO goal_amounts (goal_id, from_period, cents) VALUES (?, ?, ?)");

  const retirement = goal.get("Retirement contribution", "savings", "year", String(year - 2), RETIREMENT, "Retirement account", 1).id;
  amount.run(retirement, String(year - 2), 650000);
  amount.run(retirement, String(year - 1), 700000);
  for (const [back, cents, count] of [[2, 54500, 12], [1, 50000, 12]]) {
    for (let at = 1; at <= count; at++) arrive(RETIREMENT, `${year - back}-${String(at).padStart(2, "0")}-06`, cents);
  }
  // Paid early in the next year and counted back, which completes last year.
  const late = arrive(RETIREMENT, `${year}-01-20`, 100000);
  db.prepare("INSERT INTO goal_contributions (goal_id, transaction_id, period) VALUES (?, ?, ?)").run(retirement, late, String(year - 1));
  for (let at = `${year}-02`; at < month; at = addMonths(at, 1)) arrive(RETIREMENT, `${at}-06`, 60000);

  const start = addMonths(month, -12);
  const education = goal.get("Education savings", "education", "month", start, EDUCATION, "Education account", 2).id;
  amount.run(education, start, 20000);
  for (let back = 12; back >= 1; back--) {
    // One month missed and one short, so the history shows both.
    if (back === 7) continue;
    arrive(EDUCATION, addDays(addMonths(month, -back) + "-01", 4), back === 4 ? 10000 : 20000);
  }
}
