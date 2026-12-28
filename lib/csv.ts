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

export class CsvError extends Error {}

/** RFC 4180 rows, with CRLF, LF or CR endings. Blank lines are dropped; `line` is where each row starts. */
export function parseCsv(text: string, { maxRows = 50_001, maxColumns = 60 } = {}) {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [], cell = "", quoted = false, line = 1, start = 1;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const endCell = () => {
    if (cells.length >= maxColumns) throw new CsvError(`The file has more than ${maxColumns} columns`);
    cells.push(cell);
    cell = "";
  };
  const endRow = () => {
    endCell();
    if (cells.length > 1 || cells[0].trim()) {
      if (rows.length >= maxRows) throw new CsvError(`The file has more than ${(maxRows - 1).toLocaleString("en-US")} rows`);
      rows.push({ line: start, cells });
    }
    cells = [];
  };
  const special = /[",\r\n]/g;
  while (i < text.length) {
    if (quoted) {
      const end = text.indexOf('"', i);
      if (end < 0) throw new CsvError(`A quoted value starting on line ${start} is never closed`);
      const part = text.slice(i, end);
      cell += part;
      line += part.match(/\r\n|\r|\n/g)?.length ?? 0;
      if (text[end + 1] === '"') {
        cell += '"';
        i = end + 2;
      } else {
        quoted = false;
        i = end + 1;
      }
      continue;
    }
    special.lastIndex = i;
    const found = special.exec(text);
    const at = found ? found.index : text.length;
    cell += text.slice(i, at);
    i = at;
    if (!found) break;
    i++;
    if (found[0] === ",") endCell();
    else if (found[0] === '"') {
      // A quote opens a quoted value only at its start; elsewhere it is part of the text.
      if (cell === "") quoted = true;
      else cell += '"';
    } else {
      if (found[0] === "\r" && text[i] === "\n") i++;
      endRow();
      start = ++line;
    }
  }
  if (quoted) throw new CsvError(`A quoted value starting on line ${start} is never closed`);
  if (cell !== "" || cells.length) endRow();
  return rows;
}
