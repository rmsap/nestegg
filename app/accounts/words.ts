import { ago, dateWords, localDate } from "../../lib/dates";
import type { Account } from "../../server/accounts/queries";

export function updatedWords(account: Account) {
  if (account.closed_at) return `Closed ${dateWords(account.closed_at.slice(0, 10))}`;
  if (account.connection_id !== null) return account.last_synced_at ? ago(account.last_synced_at) : "Not synced yet";
  return account.balance_as_of ? `As of ${dateWords(localDate(account.balance_as_of))}` : "Added by hand";
}

const STALE = 3 * 86_400_000;

export function connectionWarning(account: Account) {
  if (account.connection_id === null || account.closed_at) return null;
  if (!account.connection_enabled) return "Connection is off";
  if (account.connection_status === "needs_reauth") return "Sign in to the bank again";
  if (account.connection_status === "error") return "Last sync failed";
  return account.last_synced_at && Date.now() - Date.parse(account.last_synced_at) > STALE ? "Not synced recently" : null;
}
