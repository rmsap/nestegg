export const categoryIconNames = [
  "tag", "home", "groceries", "dining", "coffee", "shopping", "transport", "car", "fuel", "utilities", "phone", "internet",
  "insurance", "health", "fitness", "entertainment", "travel", "education", "gifts", "pets", "kids", "income", "savings", "transfer",
] as const;

export type CategoryIconName = (typeof categoryIconNames)[number];

export function categoryIconName(value: unknown): CategoryIconName {
  return categoryIconNames.find((name) => name === value) ?? "tag";
}
