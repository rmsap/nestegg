export const categoryIconNames = [
  "tag", "home", "groceries", "dining", "coffee", "shopping", "transport", "car", "fuel", "utilities", "phone", "internet",
  "insurance", "health", "fitness", "entertainment", "travel", "education", "gifts", "pets", "kids", "income", "savings", "transfer",
  "water", "waste", "repair", "clothing", "furniture", "electronics", "taxi", "parking", "card", "cash", "bank", "taxes", "charity",
] as const;

export type CategoryIconName = (typeof categoryIconNames)[number];

export function categoryIconName(value: unknown): CategoryIconName {
  return categoryIconNames.find((name) => name === value) ?? "tag";
}
