// Normalization helpers, ported from hhihc_hiring_parser/normalize.py.

function titleCase(text) {
  return text
    .toLowerCase()
    .replace(/(^|[\s'-])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
}

export function normalizeName(value) {
  if (!value) return "";
  let name = String(value).trim().split(/\s+/).join(" ");
  // "Doe, Jane" -> "Jane Doe"
  if (name.includes(",")) {
    const [last, ...rest] = name.split(",");
    const first = rest.join(",").trim();
    if (first && last.trim()) name = `${first} ${last.trim()}`;
  }
  return name === name.toUpperCase() || name === name.toLowerCase() ? titleCase(name) : name;
}

export function normalizeEmail(value) {
  return value ? String(value).trim().toLowerCase() : "";
}

export function phoneDigits(value) {
  if (!value) return "";
  let digits = String(value).replace(/[^0-9]/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  return digits;
}

export function normalizePhone(value) {
  const digits = phoneDigits(value);
  return digits.length === 10 ? `+1${digits}` : "";
}

export function formatPhone(phone) {
  const digits = phoneDigits(phone);
  if (digits.length !== 10) return phone || "";
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function isoDate(year, month, day) {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return "";
  }
  const pad = (n) => String(n).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(day)}`;
}

// Return an ISO date string (YYYY-MM-DD) or "" — same accepted shapes
// as the Python parse_date.
export function parseDate(value) {
  if (!value) return "";
  const text = String(value).trim();
  let m = text.match(/^([0-9]{4})[-/]([0-9]{1,2})[-/]([0-9]{1,2})/);
  if (m) return isoDate(+m[1], +m[2], +m[3]);
  m = text.match(/^([0-9]{1,2})[/-]([0-9]{1,2})[/-]([0-9]{4})$/);
  if (m) return isoDate(+m[3], +m[1], +m[2]);
  m = text.match(/^([0-9]{1,2})\/([0-9]{1,2})\/([0-9]{2})$/);
  if (m) return isoDate(2000 + +m[3], +m[1], +m[2]);
  m = text.match(/^([A-Za-z]{3,9})\.?\s+([0-9]{1,2}),?\s+([0-9]{4})$/);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) {
    return isoDate(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]);
  }
  m = text.match(/^([0-9]{1,2})\s+([A-Za-z]{3,9})\.?\s+([0-9]{4})$/);
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) {
    return isoDate(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1]);
  }
  m = text.match(/([0-9]{4})-([0-9]{2})-([0-9]{2})/);
  if (m) return isoDate(+m[1], +m[2], +m[3]);
  return "";
}

// 'Roanoke, VA' -> ['Roanoke', 'VA']; 'Roanoke' -> ['Roanoke', '']
export function splitLocation(value) {
  if (!value) return ["", ""];
  const parts = String(value)
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return ["", ""];
  if (parts.length >= 2 && parts[parts.length - 1].length <= 3) {
    return [titleCase(parts.slice(0, -1).join(", ")), parts[parts.length - 1].toUpperCase()];
  }
  return [titleCase(parts[0]), ""];
}
