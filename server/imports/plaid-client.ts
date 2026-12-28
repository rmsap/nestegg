import { ProviderError } from "./transaction-provider.ts";
import type { ProviderContext } from "./transaction-provider.ts";

export type Json = Record<string, unknown>;

const HOSTS: Record<string, string> = { sandbox: "https://sandbox.plaid.com", production: "https://production.plaid.com" };
const AUTH = new Set([
  "ITEM_LOGIN_REQUIRED", "INVALID_ACCESS_TOKEN", "ITEM_NOT_FOUND", "ACCESS_NOT_GRANTED", "USER_PERMISSION_REVOKED", "INVALID_CREDENTIALS",
  "INVALID_MFA", "ITEM_LOCKED", "PASSWORD_RESET_REQUIRED", "USER_SETUP_REQUIRED",
]);
export const NOT_READY = "Plaid is still preparing this connection's transactions";

export const invalid = (message: string) => new ProviderError("invalid", message);
export const object = (value: unknown): Json | null => (value && typeof value === "object" && !Array.isArray(value) ? value as Json : null);
export const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

function failure(status: number, body: Json | null) {
  const type = text(body?.error_type), found = text(body?.error_code);
  const code = found && /^[A-Z0-9_]{1,64}$/.test(found) ? found : undefined;
  const said = code ? `Plaid: ${code}` : undefined;
  if (code === "PRODUCT_NOT_READY") return new ProviderError("unavailable", NOT_READY);
  if (status === 429 || type === "RATE_LIMIT_EXCEEDED") return new ProviderError("rate_limit", said ?? "Plaid rate limit reached");
  if (code && AUTH.has(code)) return new ProviderError("auth", said!);
  if (type === "INSTITUTION_ERROR" || type === "API_ERROR" || status >= 500) return new ProviderError("unavailable", said ?? "Plaid is unavailable");
  return invalid(said ?? "Plaid rejected the request");
}

export async function call(ctx: ProviderContext, path: string, body: Json): Promise<Json> {
  const { clientId, secret, environment } = ctx.settings;
  if (!clientId || !secret || !environment || !HOSTS[environment]) throw invalid("Plaid is not configured");
  let response: Response;
  try {
    response = await ctx.request(HOSTS[environment] + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "PLAID-CLIENT-ID": clientId, "PLAID-SECRET": secret, "Plaid-Version": "2020-09-14" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
      cache: "no-store",
    });
  } catch {
    throw new ProviderError("unavailable", "Plaid could not be reached");
  }
  let json: Json | null = null;
  try {
    json = object(await response.json());
  } catch {}
  if (!response.ok) throw failure(response.status, json);
  if (!json) throw invalid("Plaid returned an unreadable response");
  return json;
}

// Plaid amounts are JSON numbers; formatting to two decimals keeps float arithmetic off the value. Positive is money out.
export function cents(value: unknown) {
  const match = typeof value === "number" && Number.isFinite(value) ? /^(-?)(\d+)\.(\d{2})$/.exec(value.toFixed(2)) : null;
  const magnitude = match ? Number(match[2] + match[3]) : NaN;
  if (!match || !Number.isSafeInteger(magnitude)) throw invalid("Plaid returned an invalid amount");
  return match[1] ? -magnitude : magnitude;
}

export const negate = (value: number) => (value === 0 ? 0 : -value);
