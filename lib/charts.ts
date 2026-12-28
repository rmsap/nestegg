export type Point = { x: number; y: number };

/** Round steps of 1, 2, 2.5 or 5 times a power of ten that cover every value, in whole cents. */
export function niceScale(values: number[], { count = 4, zero = false } = {}) {
  const known = values.filter(Number.isFinite);
  let low = known.reduce((least, value) => Math.min(least, value), known[0] ?? 0);
  let high = known.reduce((most, value) => Math.max(most, value), known[0] ?? 0);
  if (zero) {
    low = Math.min(low, 0);
    high = Math.max(high, 0);
  }
  if (low === high) {
    const pad = Math.max(Math.abs(low) / 10, 100);
    if (low !== 0) low -= zero && low > 0 ? 0 : pad;
    high += zero && high < 0 ? 0 : pad;
  }
  const raw = (high - low) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, Math.ceil([1, 2, 2.5, 5, 10].map((size) => size * power).find((size) => size >= raw * 0.999) ?? raw));
  // Adding zero turns -0 into 0.
  const min = Math.floor(low / step) * step + 0;
  const max = Math.ceil(high / step) * step + 0;
  const ticks = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, index) => min + index * step);
  return { min, max, ticks };
}

/** Maps a value in [min, max] onto [from, to]; an empty domain maps to the middle. */
export function scale(value: number, min: number, max: number, from: number, to: number) {
  return max === min ? (from + to) / 2 : from + (value - min) / (max - min) * (to - from);
}

/** Evenly spread positions across 0..width; a single item sits in the middle. */
export function spread(count: number, width = 100) {
  return Array.from({ length: count }, (_, index) => count === 1 ? width / 2 : index * width / (count - 1));
}

const round = (value: number) => Math.round(value * 100) / 100;

export function linePath(points: Point[]) {
  // A lone point draws a zero-length segment so that a round cap shows it.
  const list = points.length === 1 ? [points[0], points[0]] : points;
  return list.map(({ x, y }, index) => `${index ? "L" : "M"}${round(x)} ${round(y)}`).join("");
}

export function areaPath(points: Point[], baseline: number) {
  if (points.length < 2) return "";
  return `${linePath(points)}L${round(points[points.length - 1].x)} ${round(baseline)}L${round(points[0].x)} ${round(baseline)}Z`;
}

/** Shares of the positive total; zero and negative values take none. */
export function shares(values: number[]) {
  const total = values.reduce((sum, value) => sum + Math.max(value, 0), 0);
  return values.map((value) => total > 0 ? Math.max(value, 0) / total : 0);
}

/** A point on a circle, with turns counted clockwise from the top. */
export function onCircle(center: number, radius: number, turn: number): Point {
  const angle = turn * 2 * Math.PI - Math.PI / 2;
  return { x: round(center + radius * Math.cos(angle)), y: round(center + radius * Math.sin(angle)) };
}

/** A ring segment between two turns. A full turn is drawn as two halves. */
export function ringPath(center: number, outer: number, inner: number, from: number, to: number): string {
  if (to - from >= 0.9999) return ringPath(center, outer, inner, from, from + 0.5) + ringPath(center, outer, inner, from + 0.5, from + 0.9998);
  const large = to - from > 0.5 ? 1 : 0;
  const a = onCircle(center, outer, from), b = onCircle(center, outer, to);
  const c = onCircle(center, inner, to), d = onCircle(center, inner, from);
  return `M${a.x} ${a.y}A${outer} ${outer} 0 ${large} 1 ${b.x} ${b.y}L${c.x} ${c.y}A${inner} ${inner} 0 ${large} 0 ${d.x} ${d.y}Z`;
}

/** Keeps the first slots and sums the rest into "Other", so colors are never reused. */
export function foldSegments<T extends { name: string; value: number }>(list: T[], slots = 8): (T | { name: string; value: number })[] {
  if (list.length <= slots) return list;
  const rest = list.slice(slots - 1);
  return [...list.slice(0, slots - 1), { name: "Other", value: rest.reduce((sum, item) => sum + item.value, 0) }];
}

export function chartColor(index: number) {
  return `var(--color-chart-${(index % 8) + 1})`;
}

/** Average rounded to a whole cent, half away from zero. */
export function average(values: number[]) {
  if (!values.length) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sign(mean) * Math.round(Math.abs(mean));
}

/** Indexes of at most `limit` evenly stepped labels, always including the first. */
export function labelIndexes(count: number, limit = 6) {
  const step = Math.max(1, Math.ceil(count / limit));
  return Array.from({ length: Math.ceil(count / step) }, (_, index) => index * step);
}

const compact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1, minimumFractionDigits: 0 });

/** Short axis labels such as $12.5K. */
export function axisMoney(cents: number) {
  return compact.format(cents / 100);
}

/**
 * The readout target under a pointer, with x and y as percentages of the plot.
 * A target with a span wins when the pointer is inside it; y is compared only when the target has one.
 */
export function nearestTarget(targets: { x: number; y?: number; span?: [number, number] }[], x: number, y: number) {
  let best = -1;
  let distance = Infinity;
  for (const [index, target] of targets.entries()) {
    if (target.span && x >= target.span[0] && x <= target.span[1]) return index;
    const next = Math.hypot(target.x - x, target.y === undefined ? 0 : target.y - y);
    if (next < distance) [best, distance] = [index, next];
  }
  return best;
}
