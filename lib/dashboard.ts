export const widgetNames = {
  attention: "Needs attention", spending: "Spending", netWorth: "Net worth", budget: "Budget", cashFlow: "Cash flow",
  transactions: "Recent transactions", bills: "Upcoming bills", goals: "Goals", investments: "Investments", debt: "Debt",
} as const;
export type WidgetKey = keyof typeof widgetNames;

export type Side = "left" | "right";
/** A widget's place. Order within a column is order in the list. */
export type Placed = { key: WidgetKey; side: Side; hidden: boolean };

const left: WidgetKey[] = ["spending", "transactions", "netWorth", "cashFlow", "investments"];
const right: WidgetKey[] = ["attention", "budget", "bills", "goals", "debt"];

export const defaultLayout = (): Placed[] => [
  ...left.map((key): Placed => ({ key, side: "left", hidden: false })),
  ...right.map((key): Placed => ({ key, side: "right", hidden: false })),
];

export const isWidgetKey = (value: unknown): value is WidgetKey => typeof value === "string" && Object.hasOwn(widgetNames, value);

/** A list from storage or a form as a whole layout: unknown and repeated keys are dropped, missing ones keep their default place. */
export function completeLayout(list: unknown): Placed[] {
  const found = new Map<WidgetKey, Placed>();
  for (const item of Array.isArray(list) ? list : []) {
    const { key, side, hidden } = (item ?? {}) as Record<string, unknown>;
    if (!isWidgetKey(key) || found.has(key)) continue;
    found.set(key, { key, side: side === "right" ? "right" : "left", hidden: hidden === true || hidden === 1 });
  }
  return [...found.values(), ...defaultLayout().filter((item) => !found.has(item.key))];
}

export const column = (list: Placed[], side: Side) => list.filter((item) => item.side === side);

/** Puts a widget in a column, before another one or at the end. */
export function placeWidget(list: Placed[], key: WidgetKey, side: Side, before?: WidgetKey): Placed[] {
  const moving = list.find((item) => item.key === key);
  if (!moving || before === key) return list;
  const rest = list.filter((item) => item !== moving);
  const at = before ? rest.findIndex((item) => item.key === before) : -1;
  rest.splice(at < 0 ? rest.length : at, 0, { ...moving, side });
  return rest;
}

/** Swaps a widget with its neighbor in the same column. */
export function shiftWidget(list: Placed[], key: WidgetKey, step: -1 | 1): Placed[] {
  const moving = list.find((item) => item.key === key);
  if (!moving) return list;
  const peers = column(list, moving.side);
  const other = peers[peers.indexOf(moving) + step];
  if (!other) return list;
  return list.map((item) => item === moving ? other : item === other ? moving : item);
}

/** A widget's figures, or nothing when reading them failed, so that one fault stays in its own box. */
export function attempt<T>(name: string, work: () => T): { value: T } | null {
  try {
    return { value: work() };
  } catch (error) {
    console.error(`Overview: ${name} could not be read`, error instanceof Error ? error.message : "");
    return null;
  }
}
