import type { DatabaseSync } from "node:sqlite";
import { csv, csvAmount } from "../../lib/csv.ts";
import type { TransactionFilter } from "../../lib/transaction-filters.ts";
import { filterSql } from "../transactions/filter.ts";

const page = 1000;

export const transactionHeader = ["Date", "Merchant", "Original description", "Amount", "Category", "Account", "Tags", "Notes", "Type", "Status", "Reviewed", "Hidden"];

/** The ledger as CSV, a page at a time, newest first. */
export function* transactionsCsv(db: DatabaseSync, userId: number, filter: TransactionFilter, today: string) {
  const { where, params } = filterSql(userId, filter, today);
  const select = db.prepare(`SELECT l.id, l.date, l.merchant, l.original_description, l.amount_cents, l.category_name, l.account_name,
      (SELECT group_concat(x.name, '; ' ORDER BY x.name) FROM transaction_tags tt JOIN tags x ON x.id = tt.tag_id AND x.user_id = l.user_id
        WHERE tt.transaction_id = l.id) AS tags, l.memo, l.type, l.pending, l.reviewed, l.hidden
    FROM ledger l WHERE ${where} AND (l.date, l.id) < ($afterDate, $afterId) ORDER BY l.date DESC, l.id DESC LIMIT ${page}`);
  const yes = (value: unknown) => value ? "Yes" : "No";
  yield csv([transactionHeader]);
  let afterDate = "9999-99-99", afterId = 0;
  for (;;) {
    const rows = select.all({ ...params, afterDate, afterId });
    if (!rows.length) return;
    yield csv(rows.map((row) => [
      String(row.date), String(row.merchant), String(row.original_description ?? ""), csvAmount(Number(row.amount_cents)),
      String(row.category_name ?? ""), String(row.account_name), String(row.tags ?? ""), String(row.memo ?? ""), String(row.type),
      row.pending ? "Pending" : "Posted", yes(row.reviewed), yes(row.hidden),
    ]));
    afterDate = String(rows.at(-1)!.date);
    afterId = Number(rows.at(-1)!.id);
  }
}

export function* balancesCsv(db: DatabaseSync, userId: number) {
  const select = db.prepare(`SELECT s.account_id, COALESCE(a.display_name, a.name) AS account, s.date, s.balance_cents, a.class, s.source
    FROM balance_snapshots s JOIN accounts a ON a.id = s.account_id
    WHERE a.user_id = $user AND (s.account_id, s.date) > ($account, $date) ORDER BY s.account_id, s.date LIMIT ${page}`);
  yield csv([["Account", "Date", "Balance", "Type", "Source"]]);
  let account = 0, date = "";
  for (;;) {
    const rows = select.all({ user: userId, account, date });
    if (!rows.length) return;
    yield csv(rows.map((row) => [
      String(row.account), String(row.date), csvAmount(Number(row.balance_cents)), String(row.class), String(row.source),
    ]));
    account = Number(rows.at(-1)!.account_id);
    date = String(rows.at(-1)!.date);
  }
}

const through = (column: string, table: string) => `${column} IN (SELECT id FROM ${table} WHERE user_id = $user)`;
const byAccount = through("account_id", "accounts");
const byTransaction = `transaction_id IN (SELECT t.id FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.user_id = $user)`;

/** What the archive holds. Columns are listed one by one, so a new one is not exported until someone says so. */
export const archived: Record<string, { where: string; columns: string; omitted?: string }> = {
  users: { where: "id = $user", columns: "id username currency primary_color color_mode review_mode count_pending budget_mode debt_extra_cents review_done_month check_updates dismissed_version created_at", omitted: "password_hash session_version" },
  connections: { where: "user_id = $user", columns: "id user_id provider label status enabled last_synced_at last_error notices details_requested_at created_at", omitted: "credential_encrypted" },
  accounts: { where: "user_id = $user", columns: "id user_id name display_name kind class subtype provider_subtype currency balance_cents balance_as_of connection_id external_id institution last_four closed_at created_at goal_buffer_cents notes position hidden exclude_from_net_worth exclude_transactions credit_limit_cents provider_credit_limit_cents apr_bps provider_apr_bps minimum_payment_cents provider_minimum_payment_cents planned_payment_cents due_day provider_due_day next_due_date overdue statement_balance_cents provider_statement_balance_cents statement_date provider_statement_date secured_by_account_id" },
  balance_snapshots: { where: byAccount, columns: "account_id date balance_cents source import_id" },
  categories: { where: "user_id = $user", columns: "id user_id name color icon type system_key parent_id position disabled exclude_from_budget budget_bucket rollover rollover_start rollover_opening_cents target_cents target_months" },
  merchants: { where: "user_id = $user", columns: "id user_id name default_category_id detect_recurring" },
  merchant_aliases: { where: "user_id = $user", columns: "user_id match_key merchant_id" },
  transactions: { where: byAccount, columns: "id account_id date user_date authorized_date amount_cents kind category_id category_source merchant merchant_id merchant_locked original_description counterparty provider_category provider_confidence provider_merchant_id external_id pending reviewed hidden memo source activity split_parent_id user_fields balance_delta_cents removed_at first_seen_sync_run_id import_id created_at" },
  tags: { where: "user_id = $user", columns: "id user_id name color" },
  transaction_tags: { where: byTransaction, columns: "transaction_id tag_id" },
  transaction_changes: { where: "user_id = $user", columns: "id user_id transaction_id field old_value new_value actor at rule_name" },
  rules: { where: "user_id = $user", columns: "id user_id position enabled conditions actions" },
  imports: { where: "user_id = $user", columns: "id user_id kind file_name row_count created created_at" },
  budget_months: { where: "user_id = $user", columns: "user_id month expected_income_cents flex_cents" },
  budget_limits: { where: "user_id = $user", columns: "user_id month category_id limit_cents" },
  budget_defaults: { where: "user_id = $user", columns: "user_id category_id from_month limit_cents" },
  goals: { where: "user_id = $user", columns: "id user_id name target_cents saved_cents account_id funding_mode state funding target_date monthly_cents icon position archived_at" },
  goal_purchases: { where: through("goal_id", "goals"), columns: "transaction_id goal_id amount_cents" },
  goal_entries: { where: through("goal_id", "goals"), columns: "id goal_id date amount_cents source transaction_id" },
  recurring_goals: { where: "user_id = $user", columns: "id user_id name icon schedule start_period end_period source account_id merchant_id category_id source_label position archived_at" },
  goal_amounts: { where: through("goal_id", "recurring_goals"), columns: "goal_id from_period cents" },
  recurring_goal_pauses: { where: through("goal_id", "recurring_goals"), columns: "goal_id from_period until_period" },
  goal_contributions: { where: through("goal_id", "recurring_goals"), columns: "id goal_id transaction_id excluded date amount_cents label period" },
  recurring_items: { where: "user_id = $user", columns: "id user_id merchant_id account_id category_id pays_account_id type cadence anchor_date second_day start_date expected_cents amount_varies status name source edited" },
  recurring_occurrences: { where: through("item_id", "recurring_items"), columns: "id item_id due_date expected_cents state transaction_id manual" },
  saved_reports: { where: "user_id = $user", columns: "id user_id name params" },
  forecast_scenarios: { where: "user_id = $user", columns: "id user_id name data" },
  dashboard_widgets: { where: "user_id = $user", columns: "user_id widget side position hidden" },
  securities: { where: "user_id = $user", columns: "id user_id key ticker name type" },
  holdings: { where: byAccount, columns: "account_id security_id quantity price value_cents cost_basis_cents as_of" },
  holding_snapshots: { where: byAccount, columns: "account_id security_id date quantity price value_cents" },
  sync_runs: { where: through("connection_id", "connections"), columns: "id connection_id job_run_id started_at finished_at status window_start window_end accounts_seen transactions_added transactions_updated transactions_removed error" },
  events: { where: "user_id = $user", columns: "id user_id at severity type actor connection_id sync_run_id job_run_id message detail" },
  // A webhook address or mail settings can carry a secret of their own.
  notification_targets: { where: "user_id = $user", columns: "id user_id name type enabled", omitted: "config secret_encrypted" },
  notification_matchers: { where: "user_id = $user", columns: "id user_id name enabled match_severity match_types" },
  notification_matcher_targets: { where: through("matcher_id", "notification_matchers"), columns: "matcher_id target_id" },
  notification_deliveries: { where: through("target_id", "notification_targets"), columns: "id event_id target_id status attempts sent_at error" },
};

/** Tables left out on purpose: secrets, sign-in state and what belongs to the server rather than a user. */
export const notArchived = ["sessions", "sign_in_throttle", "used_connect_states", "user_providers", "providers", "jobs", "job_runs", "update_check"];

/** Everything the user owns, as JSON, a page of rows at a time. */
export function* archive(db: DatabaseSync, userId: number, now = new Date()) {
  yield `{"format":"nestegg-archive","version":1,"exportedAt":${JSON.stringify(now.toISOString())},"tables":{`;
  let first = true;
  for (const [table, { where, columns }] of Object.entries(archived)) {
    const select = db.prepare(`SELECT rowid AS export_row, ${columns.split(" ").join(", ")} FROM ${table}
      WHERE (${where}) AND rowid > $after ORDER BY rowid LIMIT ${page}`);
    yield `${first ? "" : ","}\n${JSON.stringify(table)}:[`;
    first = false;
    let after = 0, started = false;
    for (;;) {
      const rows = select.all({ user: userId, after });
      if (!rows.length) break;
      after = Number(rows.at(-1)!.export_row);
      yield rows.map(({ export_row: _, ...row }, index) => `${started || index ? "," : ""}\n${JSON.stringify(row)}`).join("");
      started = true;
    }
    yield "]";
  }
  yield "}}\n";
}

export function stream(chunks: Iterator<string>) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks.next();
      if (next.done) controller.close();
      else controller.enqueue(encoder.encode(next.value));
    },
  });
}
