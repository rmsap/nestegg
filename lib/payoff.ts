export const strategies = { planned: "Planned payments", avalanche: "Highest rate first", snowball: "Smallest balance first" } as const;
export type Strategy = keyof typeof strategies;

export type Debt = { id: number; name: string; balance: number; aprBps: number; payment: number };

export const maxMonths = 600;

/** A month's interest, rounded to the cent with halves going up. */
export const monthlyInterest = (balance: number, aprBps: number) => Math.floor((balance * aprBps * 2 + 120_000) / 240_000);

export type DebtResult = {
  id: number;
  /** Months from now until it is gone, or null when these payments never clear it. */
  months: number | null;
  interest: number;
  /** The payment does not cover a month's interest, so on its own the balance only grows. */
  shortOfInterest: boolean;
};

export type Payoff = {
  debts: DebtResult[];
  /** When the last debt goes, or null when one never does. */
  months: number | null;
  interest: number;
  /** Total owed now and after each month. */
  balances: number[];
};

/**
 * Month by month: interest is added, then payments. `planned` pays each debt its own payment and nothing more.
 * The other two keep paying the same total, plus any extra, with what a cleared debt frees going to the next.
 */
export function payoff(debts: Debt[], strategy: Strategy, { extra = 0, once = 0 }: { extra?: number; once?: number } = {}): Payoff {
  const state = debts.map((debt) => ({
    ...debt, owed: debt.balance, interest: 0, months: debt.balance <= 0 ? 0 : null as number | null,
    shortOfInterest: debt.balance > 0 && debt.payment <= monthlyInterest(debt.balance, debt.aprBps),
  }));
  const rolling = strategy !== "planned";
  const order = [...state].sort((a, b) => strategy === "snowball"
    ? a.balance - b.balance || b.aprBps - a.aprBps || a.id - b.id
    : b.aprBps - a.aprBps || a.balance - b.balance || a.id - b.id);
  const budget = debts.reduce((sum, debt) => sum + debt.payment, 0) + extra;
  // On its own, a debt that cannot be paid off is stated, not simulated.
  const open = () => state.filter((debt) => debt.months === null && (rolling || !debt.shortOfInterest));
  const balances = [state.reduce((sum, debt) => sum + debt.owed, 0)];
  for (let month = 1; month <= maxMonths && open().length; month++) {
    const live = open();
    for (const debt of live) {
      const interest = monthlyInterest(debt.owed, debt.aprBps);
      debt.owed += interest;
      debt.interest += interest;
    }
    let pool = rolling ? budget + (month === 1 ? once : 0) : 0;
    for (const debt of live) {
      const paid = Math.min(debt.payment, debt.owed, rolling ? pool : Infinity);
      debt.owed -= paid;
      if (rolling) pool -= paid;
    }
    if (rolling) for (const debt of order) {
      if (debt.months !== null) continue;
      const paid = Math.min(pool, debt.owed);
      debt.owed -= paid;
      pool -= paid;
    }
    for (const debt of live) if (debt.owed <= 0) debt.months = month;
    balances.push(state.reduce((sum, debt) => sum + debt.owed, 0));
    // Payments too small to ever catch up would otherwise grow without end.
    if (balances[month] > 1_000_000_000_000) break;
  }
  const done = state.every((debt) => debt.months !== null);
  return {
    debts: state.map(({ id, months, interest, shortOfInterest }) => ({ id, months, interest, shortOfInterest })),
    months: done ? Math.max(0, ...state.map((debt) => debt.months!)) : null,
    interest: state.reduce((sum, debt) => sum + debt.interest, 0),
    balances,
  };
}
