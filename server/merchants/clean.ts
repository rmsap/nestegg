const PREFIXES = /^(?:sq ?\*|tst\* ?|paypal ?\*|pp ?\*|pos (?:debit |purchase )?|ach (?:debit |credit )?|debit card purchase |checkcard (?:\d{4} )?|purchase authorized on \d\d\/\d\d )\s*/i;
// CO is left out because it reads as "company" far more often than it does as a state.
const STATES = "AL AK AZ AR CA CT DE FL GA HI ID IL IA KS KY LA MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split(" ");
const PLACE = new RegExp(`(?<=\\S)\\s+[A-Za-z.'-]+,?\\s+(?:${STATES.join("|")})$`);
const KEPT = new Set(["ATM", "ACH", "LLC", "USA", "TV"]);

const titleCase = (text: string) => text.split(" ").map((word) =>
  KEPT.has(word) ? word : word.toLowerCase().replace(/(^|[-/&.(])(\p{L})/gu, (_, lead: string, letter: string) => lead + letter.toUpperCase())).join(" ");

/** A statement line reduced to the merchant's name. */
export function cleanMerchant(description: string) {
  let text = description.replace(/\s+/g, " ").trim();
  for (let previous = ""; previous !== text;) {
    previous = text;
    text = text.replace(PREFIXES, "");
  }
  text = text
    .replace(/\b(?:card|x{2,}|\*{2,})[ -]?\d{4}\b/gi, " ")
    .replace(/(?:#\s*|\bstore\s+#?)\d+\b/gi, " ")
    .replace(/\b(?:ref|id|trace|conf)[ :#]+[A-Z0-9]*\d[A-Z0-9]*\b/gi, " ")
    .replace(/\b\d{4,}\b/g, " ")
    .replace(/\s+\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?=\s|$)/g, " ")
    .replace(/\s+/g, " ").trim();
  text = text.replace(PLACE, "").replace(/^[\s*#,.:-]+|[\s*#,:-]+$/g, "");
  if (!/\p{Ll}/u.test(text)) text = titleCase(text);
  return (text || description.trim()).slice(0, 80);
}

export const normalizeName = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() || name.trim().toLowerCase();

type Identity = { description: string; counterparty?: string | null; providerMerchantId?: string | null };

export function matchKey({ description, counterparty, providerMerchantId }: Identity) {
  return providerMerchantId ? "id:" + providerMerchantId : "name:" + normalizeName(counterparty || cleanMerchant(description));
}
