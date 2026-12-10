// CSV ingest with tolerant column-alias mapping, plus dedupe.
// Ported from hhihc_hiring_parser/ingest.py. Candidate objects use the
// same snake_case field names as the Python Candidate dataclass so a
// board exported here can be imported by the CLI / a future Flask
// (workspace-monitor / hhihc-staff) candidates table without renaming.

import { csvToRecords } from "./csv.js";
import {
  normalizeEmail,
  normalizeName,
  normalizePhone,
  parseDate,
  phoneDigits,
  splitLocation,
} from "./normalize.js";

// Canonical field -> accepted header aliases (compared after squashing
// case/punctuation). Indeed exports vary by account and over time.
export const ALIASES = {
  name: ["candidate name", "name", "full name", "applicant name", "candidate"],
  first_name: ["first name", "firstname", "given name"],
  last_name: ["last name", "lastname", "surname", "family name"],
  email: ["email", "email address", "candidate email", "e mail"],
  phone: ["phone", "phone number", "candidate phone", "mobile", "telephone", "cell"],
  job_title: ["job title", "job", "position", "role", "applied for", "job applied for"],
  location: ["location", "candidate location", "city state", "address"],
  city: ["city", "town"],
  state: ["state", "state province"],
  application_date: [
    "application date",
    "applied date",
    "date applied",
    "applied",
    "application submitted",
    "rsvp date",
    "date",
  ],
  status: ["status", "candidate status", "stage", "disposition"],
  resume_file: ["resume file", "resume filename", "resume", "cv file", "attachment"],
  resume_text: ["resume text", "cv text", "resume content"],
};

function squash(header) {
  return header
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .join(" ");
}

export function mapColumns(headers) {
  const squashed = new Map(headers.map((h) => [squash(h), h]));
  const mapping = {};
  for (const [field, aliases] of Object.entries(ALIASES)) {
    for (const alias of aliases) {
      const header = squashed.get(alias);
      if (header && !Object.values(mapping).includes(header)) {
        mapping[field] = header;
        break;
      }
    }
  }
  return mapping;
}

export function emptyCandidate() {
  return {
    id: "",
    name: "",
    email: "",
    phone: "",
    job_title: "",
    city: "",
    state: "",
    location_raw: "",
    application_date: "",
    status: "", // status as imported from Indeed
    resume_file: "",
    resume_text: "",
    screener: {},
    duplicates: [],
    matched_resume: "",
    score: 0,
    reasons: [],
    queue: "",
    next_action: "",
    flags: [],
    // Board workflow (not from Indeed): what the hiring team has done.
    workflow_status: "New",
    notes: "",
    next_action_date: "",
    // Export file names this person appeared in (multi-import provenance).
    sources: [],
  };
}

export function combinedText(candidate) {
  const parts = [
    candidate.city,
    candidate.state,
    candidate.location_raw,
    Object.entries(candidate.screener)
      .map(([q, a]) => `${q} ${a}`)
      .join(" "),
    candidate.resume_text,
  ];
  return parts.filter(Boolean).join("\n");
}

// Stable local id from the dedupe identity, so re-importing a newer
// export keeps the workflow status/notes attached to the same person.
// FNV-1a hash; this is an identifier, not a security control.
export function candidateId(candidate) {
  const key =
    candidate.email ||
    phoneDigits(candidate.phone) ||
    `${candidate.name.toLowerCase()}|${candidate.application_date}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `cand-${hash.toString(16).padStart(8, "0")}`;
}

export function readCandidatesCsv(text) {
  const { headers, records } = csvToRecords(text);
  const mapping = mapColumns(headers);
  const mappedHeaders = new Set(Object.values(mapping));
  const screenerHeaders = headers.filter((h) => !mappedHeaders.has(h));
  const candidates = [];
  for (const row of records) {
    if (!Object.values(row).some((v) => v && v.trim())) continue;
    const get = (field) => (mapping[field] ? (row[mapping[field]] || "").trim() : "");
    let name = normalizeName(get("name"));
    if (!name) name = normalizeName(`${get("first_name")} ${get("last_name")}`);
    let city = get("city");
    city = city ? city.charAt(0).toUpperCase() + city.slice(1) : "";
    let state = get("state").toUpperCase();
    const locationRaw = get("location");
    if (!city && locationRaw) [city, state] = splitLocation(locationRaw);
    const candidate = emptyCandidate();
    Object.assign(candidate, {
      name,
      email: normalizeEmail(get("email")),
      phone: normalizePhone(get("phone")),
      job_title: get("job_title"),
      city,
      state,
      location_raw: locationRaw,
      application_date: parseDate(get("application_date")),
      status: get("status"),
      resume_file: get("resume_file"),
      resume_text: get("resume_text"),
      screener: Object.fromEntries(
        screenerHeaders
          .map((h) => [h, (row[h] || "").trim()])
          .filter(([, answer]) => answer),
      ),
    });
    if (!candidate.phone && get("phone")) {
      candidate.flags.push(`Unusable phone in export: ${get("phone")}`);
    }
    candidate.id = candidateId(candidate);
    candidates.push(candidate);
  }
  return { candidates, mapping, screenerHeaders };
}

// Levenshtein-based similarity in [0, 1]; stands in for Python's
// SequenceMatcher ratio for the fuzzy-name dedupe check.
export function nameSimilarity(a, b) {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  if (!s || !t) return 0;
  const dp = Array.from({ length: s.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= t.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= s.length; i += 1) {
    for (let j = 1; j <= t.length; j += 1) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1),
      );
    }
  }
  return 1 - dp[s.length][t.length] / Math.max(s.length, t.length);
}

function samePerson(a, b) {
  if (a.email && b.email && a.email === b.email) return true;
  if (a.phone && b.phone && phoneDigits(a.phone) === phoneDigits(b.phone)) return true;
  if (a.name && b.name) {
    const ratio = nameSimilarity(a.name, b.name);
    if (
      ratio >= 0.92 &&
      (a.city.toLowerCase() === b.city.toLowerCase() || !a.city || !b.city)
    ) {
      // Name alone is not enough unless contact details are absent on
      // one side (avoids merging two different Jane Does).
      if (!(a.email && b.email) && !(a.phone && b.phone)) return true;
    }
  }
  return false;
}

// Keep the newest application per person; record duplicate history.
export function dedupe(candidates) {
  const kept = [];
  let removed = 0;
  const ordered = [...candidates].sort((a, b) =>
    (b.application_date || "").localeCompare(a.application_date || ""),
  );
  for (const candidate of ordered) {
    const match = kept.find((k) => samePerson(k, candidate));
    if (!match) {
      kept.push(candidate);
    } else {
      removed += 1;
      const when = candidate.application_date || "unknown date";
      match.duplicates.push(
        `Earlier application ${when} for ${candidate.job_title || "unknown role"}` +
          (candidate.status ? ` (status: ${candidate.status})` : ""),
      );
      for (const attr of ["email", "phone", "city", "state", "resume_file", "resume_text"]) {
        if (!match[attr] && candidate[attr]) match[attr] = candidate[attr];
      }
      for (const [question, answer] of Object.entries(candidate.screener)) {
        if (!(question in match.screener)) match.screener[question] = answer;
      }
      for (const source of candidate.sources || []) {
        if (!match.sources.includes(source)) match.sources.push(source);
      }
      // A merged duplicate may carry the workflow if the survivor is a
      // fresh import and the older copy was already being worked.
      if (
        match.workflow_status === "New" &&
        !match.notes &&
        !match.next_action_date &&
        (candidate.workflow_status !== "New" || candidate.notes || candidate.next_action_date)
      ) {
        match.workflow_status = candidate.workflow_status;
        match.notes = candidate.notes;
        match.next_action_date = candidate.next_action_date;
      }
    }
  }
  return { candidates: kept, removed };
}
