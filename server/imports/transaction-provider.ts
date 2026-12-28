import type { SecurityType } from "../../lib/investments.ts";

/** What an investment account row is. Only contributions and withdrawals move money in or out of the investments. */
export type Activity = "contribution" | "withdrawal" | "trade" | "dividend" | "interest" | "fee" | "tax";

export type ProviderHolding = {
  // The provider's stable id for the security.
  securityId: string;
  ticker?: string;
  name: string;
  type: SecurityType;
  // Exact decimal strings.
  quantity: string;
  price: string;
  valueCents: number;
  costBasisCents?: number | null;
  asOf: string;
};

// A field left out is unknown to the provider.
export type ProviderLiability = {
  aprBps?: number;
  minimumPaymentCents?: number;
  statementBalanceCents?: number;
  statementDate?: string;
  nextDueDate?: string;
  overdue?: boolean;
};

// A part of an account that could not be fetched. What is stored for it is kept.
export type ProviderNotice = { part: "holdings" | "activity" | "liability"; message: string };

export type FetchWindow = {
  start: string;
  end: string;
  // How far back to look for history that does not arrive incrementally.
  historyStart?: string;
};

export type ProviderTransaction = {
  externalId: string;
  date: string;
  description: string;
  // Negative is money out. Positive is money in, including refunds.
  amountCents: number;
  kind: "expense" | "income" | "transfer";
  pending: boolean;
  // The provider's own merchant name and category guess, stored verbatim.
  counterparty?: string;
  category?: string;
  // The category the provider's guess stands for, as a default category's system key.
  categoryKey?: string;
  // The provider is unsure of its guess, so the row is left for review.
  lowConfidence?: boolean;
  confidence?: string;
  // The provider's stable id for the merchant.
  merchantId?: string;
  authorizedDate?: string;
  // The external id of an earlier pending row of the same account that this row supersedes.
  replaces?: string;
  activity?: Activity;
};

export type ProviderAccount = {
  externalId: string;
  name: string;
  kind: "bank" | "credit_card" | "investment" | "loan" | "other";
  currency: string;
  // Credit card balances are positive when money is owed.
  balanceCents: number | null;
  institution?: string;
  lastFour?: string;
  // A key from the app's list for the kind; anything else is dropped.
  subtype?: string;
  creditLimitCents?: number | null;
  transactions: ProviderTransaction[];
  // Left out when holdings were not fetched; empty when the account holds nothing.
  holdings?: ProviderHolding[];
  // Left out when debt terms were not fetched.
  liability?: ProviderLiability;
  notices?: ProviderNotice[];
  // Listed only by an optional part, so one that cannot be stored is skipped instead of failing the sync.
  supplementary?: boolean;
};

export type ProviderContext = {
  // This provider's decrypted settings.
  settings: Record<string, string>;
  request: typeof fetch;
  now: Date;
  // Set by the engine during beginConnect and completeConnect.
  nonce?: string;
};

export type SettingField = {
  name: string;
  label: string;
  kind: "text" | "secret" | "file" | "choice";
  choices?: { value: string; label: string }[];
  required: boolean;
};

export type ConnectStart =
  | { kind: "form"; fields: SettingField[] }
  | { kind: "widget"; widget: string; params: Record<string, string> }
  | { kind: "redirect"; url: string };

export type ProviderAdapter = {
  // Equals providers.key.
  key: string;
  settings: SettingField[];
  transport?(settings: Record<string, string>): typeof fetch;
  // True when an existing connection can be asked to share investment and loan details.
  addsDetails?: boolean;
  // Said before a connection is removed, when removing it costs something that does not come back.
  removalNote?(settings: Record<string, string>): string | null;
  beginConnect(ctx: ProviderContext, existingCredential?: string, options?: { details?: boolean }): Promise<ConnectStart>;
  completeConnect(ctx: ProviderContext, payload: unknown, existingCredential?: string): Promise<{ credential: string; label: string }>;
  // The window is inclusive YYYY-MM-DD dates.
  fetchAccounts(ctx: ProviderContext, credential: string, window: FetchWindow): Promise<ProviderAccount[]>;
  disconnect?(ctx: ProviderContext, credential: string): Promise<void>;
  // What a stored category string means, for rows synced before it was read.
  classifyStored?(category: string, row: StoredRow): Pick<ProviderTransaction, "kind" | "categoryKey"> | undefined;
};

export type StoredRow = { accountKind: ProviderAccount["kind"]; amountCents: number };

export class ProviderError extends Error {
  kind: "auth" | "rate_limit" | "unavailable" | "invalid";
  constructor(kind: ProviderError["kind"], message: string) {
    super(message);
    this.name = "ProviderError";
    this.kind = kind;
  }
}
