/**
 * CSV reading and writing for the import/export pages. Pure functions, no
 * Express or database imports, so they can be tested directly.
 */

/** Quote a value when it holds a comma, a quote or a line break. */
export function escapeCSV(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCSVRow(values: unknown[]): string {
  return values.map(escapeCSV).join(",");
}

/** Same ceiling as csvImportSchema in shared/validation. */
export const MAX_CSV_CHARS = 2_000_000;

export interface ParsedCSV {
  headers: string[];
  rows: string[][];
  /** Set when the text is not well-formed CSV. Names the fix. */
  error?: string;
}

/**
 * Parse CSV text into a header row and data rows.
 *
 * Reads character by character rather than line by line, because a quoted
 * field may contain line breaks: a recipe written one step per line is
 * exported as a single quoted field spanning several lines, and has to come
 * back as one field.
 *
 * - `""` inside a quoted field is a literal quote.
 * - Rows end at LF, CRLF or CR outside quotes. Blank rows are skipped.
 * - A leading byte-order mark (Excel's "CSV UTF-8") is ignored.
 * - Each field is trimmed, and the " (REQUIRED)" marker the templates put on
 *   some headers is removed.
 */
export function parseCSV(csvText: string): ParsedCSV {
  // The import routes already cap the payload (csvImportSchema), but this
  // function walks the text one character at a time, so it enforces its own
  // bound and does not rely on every caller having checked.
  if (typeof csvText !== "string") {
    return { headers: [], rows: [], error: "The CSV must be sent as text." };
  }
  if (csvText.length > MAX_CSV_CHARS) {
    return {
      headers: [],
      rows: [],
      error: `The CSV is larger than ${MAX_CSV_CHARS / 1_000_000} MB. Split it into smaller files and import them one at a time.`,
    };
  }
  const text = csvText.charCodeAt(0) === 0xfeff ? csvText.slice(1) : csvText;

  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let quoteOpenedOnLine = 0;

  const endField = () => {
    record.push(field.trim());
    field = "";
  };
  const endRecord = () => {
    endField();
    // A row that is nothing but whitespace is a blank line, not data.
    if (!(record.length === 1 && record[0] === "")) records.push(record);
    record = [];
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (char === "\n") line++;
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      quoteOpenedOnLine = line;
    } else if (char === ",") {
      endField();
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      line++;
      endRecord();
    } else {
      field += char;
    }
  }
  if (field !== "" || record.length > 0) endRecord();

  if (records.length === 0) return { headers: [], rows: [] };

  const headers = records[0].map((h) => h.replace(" (REQUIRED)", "").trim());
  const rows = records.slice(1);

  if (inQuotes) {
    return {
      headers,
      rows,
      error: `A quote opened on line ${quoteOpenedOnLine} is never closed. Add the closing " or remove the stray one, then import again.`,
    };
  }
  return { headers, rows };
}

/** Pair a data row with the headers. Missing cells become empty strings. */
export function rowToObject(headers: string[], row: string[]): Record<string, string> {
  const obj: Record<string, string> = {};
  headers.forEach((header, index) => {
    obj[header] = row[index] || "";
  });
  return obj;
}

/**
 * Make text typed by a stranger safe to open in a spreadsheet.
 *
 * Excel, Google Sheets and Numbers treat a cell that starts with = + - or @
 * as a formula, also after a leading tab or carriage return. A guest's name
 * or note goes into the orders export, so a guest could plant a formula that
 * runs when the owner opens the file (for example one that sends the
 * neighbouring cells, other guests' names and notes, to a web address).
 * A leading apostrophe makes the spreadsheet show the text as text.
 *
 * Use it only on untrusted free text, not on numbers or ids: it changes what
 * comes back if the file is imported again.
 */
export function neutraliseFormula(value: string | null | undefined): string {
  if (!value) return "";
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}
