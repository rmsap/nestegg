export const minParts = 2;
export const maxParts = 20;

/** `total` cents in `count` parts that add back up exactly; the first parts take the spare cents. */
export function evenParts(total: number, count: number) {
  const base = Math.trunc(total / count), spare = total - base * count;
  return Array.from({ length: count }, (_, index) => base + (index < Math.abs(spare) ? Math.sign(spare) : 0));
}
