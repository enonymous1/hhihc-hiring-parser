// Minimal, dependency-free CSV reader/writer (RFC 4180 shape).
// Handles BOM, CRLF/LF, quoted fields with embedded commas, quotes
// ("" escape) and newlines. No network, no library to trust.

export function parseCsv(text) {
  if (typeof text !== "string") throw new TypeError("CSV input must be text");
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };
  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        field += ch;
        i += 1;
      }
    } else if (ch === '"' && field === "") {
      inQuotes = true;
      i += 1;
    } else if (ch === ",") {
      endField();
      i += 1;
    } else if (ch === "\r") {
      endRow();
      i += src[i + 1] === "\n" ? 2 : 1;
    } else if (ch === "\n") {
      endRow();
      i += 1;
    } else {
      field += ch;
      i += 1;
    }
  }
  if (inQuotes) throw new Error("CSV has an unterminated quoted field");
  // Final row without a trailing newline.
  if (field !== "" || row.length > 0) endRow();
  return rows;
}

// Rows -> array of objects keyed by the header row. Blank lines are
// skipped; short rows are padded, extra cells are dropped (the caller
// reports the header mapping, so a malformed export is visible).
export function csvToRecords(text) {
  const rows = parseCsv(text).filter((r) => r.some((cell) => cell.trim() !== ""));
  if (rows.length === 0) throw new Error("CSV is empty");
  const headers = rows[0].map((h) => h.trim());
  if (!headers.some(Boolean)) throw new Error("CSV has no header row");
  const records = rows.slice(1).map((r) => {
    const record = {};
    headers.forEach((header, idx) => {
      if (header) record[header] = (r[idx] ?? "").trim();
    });
    return record;
  });
  return { headers: headers.filter(Boolean), records };
}

// Spreadsheet formula injection guard: a candidate-controlled cell that
// starts with =, +, -, @ (or a tab/CR before one) can execute as a
// formula when the export is opened in Excel/Sheets. Prefix with an
// apostrophe, which spreadsheet apps treat as "text follows".
export function guardFormula(value) {
  const text = String(value ?? "");
  return /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
}

function escapeCell(value) {
  const text = guardFormula(value);
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function toCsv(headers, rows) {
  const lines = [headers.map(escapeCell).join(",")];
  for (const row of rows) lines.push(row.map(escapeCell).join(","));
  return lines.join("\r\n") + "\r\n";
}
