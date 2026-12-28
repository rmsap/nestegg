export const securityTypes = {
  stock: "Stocks", etf: "ETFs", mutual_fund: "Mutual funds", bond: "Bonds", cash: "Cash", crypto: "Crypto", option: "Options", other: "Other",
} as const;
export type SecurityType = keyof typeof securityTypes;

export const isSecurityType = (value: unknown): value is SecurityType => typeof value === "string" && Object.hasOwn(securityTypes, value);

// Quantities and prices are exact decimals, held as integers scaled by ten places.
const PLACES = 10;
const SCALE = 10n ** BigInt(PLACES);
const LIMIT = 10n ** 15n * SCALE;

/** A plain decimal string as a scaled integer, or null when it cannot be read exactly. */
export function parseDecimal(value: unknown) {
  if (typeof value !== "string") return null;
  const match = /^(-?)(\d{1,15})(?:\.(\d{0,10}))?$/.exec(value.trim());
  if (!match) return null;
  const scaled = BigInt(match[2]) * SCALE + BigInt((match[3] ?? "").padEnd(PLACES, "0"));
  return scaled > LIMIT ? null : match[1] ? -scaled : scaled;
}

export function formatDecimal(scaled: bigint) {
  const magnitude = scaled < 0n ? -scaled : scaled;
  const fraction = String(magnitude % SCALE).padStart(PLACES, "0").replace(/0+$/, "");
  return `${scaled < 0n ? "-" : ""}${magnitude / SCALE}${fraction ? "." + fraction : ""}`;
}

export function addDecimals(a: string, b: string) {
  return formatDecimal((parseDecimal(a) ?? 0n) + (parseDecimal(b) ?? 0n));
}

/** Quantity times price in cents, half away from zero; null when either cannot be read or the result is too large. */
export function valueCents(quantity: string, price: string) {
  const q = parseDecimal(quantity), p = parseDecimal(price);
  if (q === null || p === null) return null;
  const product = q * p, unit = SCALE * SCALE / 100n;
  const magnitude = product < 0n ? -product : product;
  const cents = Number((magnitude + unit / 2n) / unit);
  if (!Number.isSafeInteger(cents)) return null;
  return product < 0n ? -cents || 0 : cents;
}

const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
export const quantityWords = (quantity: string) => count.format(Number(quantity));

const unitPrice = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
export const priceWords = (price: string) => unitPrice.format(Number(price));
