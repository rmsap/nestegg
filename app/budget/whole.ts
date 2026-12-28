/** Whole dollars, for the year grid. Halves round away from zero. */
export const whole = (cents: number) => (cents < 0 ? "-$" : "$") + Math.round(Math.abs(cents) / 100).toLocaleString("en-US");
