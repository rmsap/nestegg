export type Cell = string | number;

const risky = /^[=+\-@\t\r]/;
const number = /^-?\d+(\.\d+)?$/;

/** A spreadsheet reads a cell starting like a formula as one, so such text is quoted off. Plain numbers stay numbers. */
export function csvCell(value: Cell) {
  let text = String(value);
  if (typeof value === "string" && risky.test(text) && !number.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const csv = (rows: Cell[][]) => rows.map((row) => row.map(csvCell).join(",") + "\r\n").join("");

/** Cents as a plain decimal, such as -12.05. */
export function csvAmount(cents: number) {
  const size = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.floor(size / 100)}.${String(size % 100).padStart(2, "0")}`;
}
