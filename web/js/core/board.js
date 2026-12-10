// Board-level operations: CSV -> scored board, plain-text resume
// matching, CSV/JSON export, and the versioned state schema used for
// local saving and backup files.
//
// State schema v1 (JSON export / IndexedDB / future Flask import):
// {
//   schema_version: 1,
//   exported_at: ISO string,
//   source: { file_name, input_rows, duplicates_removed, mapping,
//             screener_headers, imported_at,
//             files: [{ file_name, input_rows, mapping,
//                       screener_headers }] },
//   config: { ...DEFAULT_CONFIG shape },
//   candidates: [ candidate objects, snake_case fields matching the
//                 Python Candidate dataclass, plus id /
//                 workflow_status / notes / next_action_date /
//                 sources (export files the person appeared in) ],
//   unmatched_resumes: [file names]
// }

import { mergeConfig } from "./config.js";
import { csvToRecords, toCsv } from "./csv.js";
import { candidateId, dedupe, emptyCandidate, readCandidatesCsv } from "./ingest.js";
import { normalizeEmail, normalizePhone, parseDate, phoneDigits } from "./normalize.js";
import { QUEUES, rescoreAll } from "./scoring.js";

export const SCHEMA_VERSION = 1;

export const WORKFLOW_STATUSES = [
  "New",
  "Called",
  "Texted",
  "Interview booked",
  "Interviewed",
  "Offered",
  "Hired",
  "On hold",
  "Rejected (confirmed)",
  "Withdrawn",
];

function sortBoard(candidates) {
  candidates.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return candidates;
}

function summarizeSource(files, uniqueCount) {
  const inputRows = files.reduce((sum, f) => sum + (f.input_rows || 0), 0);
  const mapping = {};
  const screenerHeaders = [];
  for (const file of files) {
    for (const [field, header] of Object.entries(file.mapping || {})) {
      if (!(field in mapping)) mapping[field] = header;
    }
    for (const header of file.screener_headers || []) {
      if (!screenerHeaders.includes(header)) screenerHeaders.push(header);
    }
  }
  return {
    file_name:
      files.length === 1
        ? files[0].file_name
        : `${files.length} files: ${files.map((f) => f.file_name).join(", ")}`,
    files,
    input_rows: inputRows,
    duplicates_removed: Math.max(0, inputRows - uniqueCount),
    mapping,
    screener_headers: screenerHeaders,
    imported_at: new Date().toISOString(),
  };
}

// Process one or more files together. Candidate exports are deduped
// across all files (newest application wins). A ranked call-sheet CSV
// exported by this board is recognized and used to restore workflow
// status/notes/next-action dates onto the rebuilt pool, so dropping
// the original exports + the last call sheet in together rebuilds
// the board after a loss. Returns { board, report }.
export function processCsvTexts(files, config) {
  if (!files.length) throw new Error("No files to import.");
  const exportFiles = [];
  const callSheets = [];
  for (const file of files) {
    (isCallSheet(file.text) ? callSheets : exportFiles).push(file);
  }

  const allCandidates = [];
  const fileInfos = [];
  for (const file of exportFiles) {
    const { candidates, mapping, screenerHeaders } = readCandidatesCsv(file.text);
    for (const candidate of candidates) candidate.sources = [file.name];
    allCandidates.push(...candidates);
    fileInfos.push({
      file_name: file.name,
      input_rows: candidates.length,
      mapping,
      screener_headers: screenerHeaders,
    });
  }

  let candidates;
  let rebuiltFromCallSheet = false;
  if (exportFiles.length) {
    candidates = dedupe(allCandidates).candidates;
  } else {
    // Only call sheet(s): rebuild a partial pool from them. Screener
    // answers are gone, so scores/queues are indicative only.
    rebuiltFromCallSheet = true;
    const fromSheets = callSheets.flatMap((file) => candidatesFromCallSheet(file));
    candidates = dedupe(fromSheets).candidates;
    for (const file of callSheets) {
      fileInfos.push({
        file_name: file.name,
        input_rows: candidatesFromCallSheet(file).length,
        mapping: {},
        screener_headers: [],
      });
    }
  }

  rescoreAll(candidates, config);
  const report = {
    files: files.map((f) => f.name),
    export_files: exportFiles.length,
    call_sheets: callSheets.length,
    input_rows: fileInfos.reduce((sum, f) => sum + f.input_rows, 0),
    unique: candidates.length,
    rebuilt_from_call_sheet: rebuiltFromCallSheet,
    workflow_restored: 0,
    call_sheet_unmatched: [],
  };
  if (exportFiles.length) {
    for (const sheet of callSheets) {
      const result = applyCallSheet(candidates, sheet.text);
      report.workflow_restored += result.matched;
      report.call_sheet_unmatched.push(...result.unmatched);
    }
  }
  sortBoard(candidates);
  return {
    board: {
      candidates,
      source: summarizeSource(fileInfos, candidates.length),
      unmatched_resumes: [],
    },
    report,
  };
}

export function processCsvText(text, config, sourceName = "") {
  return processCsvTexts([{ name: sourceName, text }], config).board;
}

// Merge a newly imported board into the current one: candidates are
// deduped across both, workflow on the current board is preserved,
// and the source file list grows. Returns { board, report } where
// report.added counts people who were not on the board before.
export function mergeBoards(current, incoming, config) {
  const beforeIds = new Set(current.candidates.map((c) => c.id));
  const combined = [...current.candidates, ...incoming.candidates];
  const { candidates } = dedupe(combined);
  carryWorkflow(candidates, current.candidates);
  rescoreAll(candidates, config);
  sortBoard(candidates);

  const files = [...(current.source.files || [])];
  if (!files.length && current.source.file_name) {
    files.push({
      file_name: current.source.file_name,
      input_rows: current.source.input_rows || current.candidates.length,
      mapping: current.source.mapping || {},
      screener_headers: current.source.screener_headers || [],
    });
  }
  for (const file of incoming.source.files || []) {
    const existing = files.findIndex((f) => f.file_name === file.file_name);
    if (existing >= 0) files[existing] = file;
    else files.push(file);
  }
  const unmatched = [
    ...new Set([...(current.unmatched_resumes || []), ...(incoming.unmatched_resumes || [])]),
  ];
  return {
    board: {
      candidates,
      source: summarizeSource(files, candidates.length),
      unmatched_resumes: unmatched,
    },
    report: {
      added: candidates.filter((c) => !beforeIds.has(c.id)).length,
      total: candidates.length,
      duplicates_merged: combined.length - candidates.length,
    },
  };
}

/* ---------------- Ranked call-sheet restore ---------------- */

function headerKey(header) {
  return header.trim().toLowerCase();
}

// A call sheet is this board's own ranked CSV export, identified by
// its distinctive header combination (an Indeed export will not have
// "Workflow status" + "Score reasons").
export function isCallSheet(text) {
  try {
    const { headers } = csvToRecords(text);
    const keys = new Set(headers.map(headerKey));
    return keys.has("workflow status") && keys.has("score reasons") && keys.has("rank");
  } catch {
    return false;
  }
}

function unguard(value) {
  // Undo the spreadsheet formula guard applied on export ('+1…, '=…).
  const text = String(value ?? "").trim();
  return /^'[=+\-@]/.test(text) ? text.slice(1) : text;
}

function callSheetRows(text) {
  const { records } = csvToRecords(text);
  return records.map((record) => {
    const row = {};
    for (const [header, value] of Object.entries(record)) {
      row[headerKey(header)] = unguard(value);
    }
    return row;
  });
}

function matchCallSheetRow(candidates, row) {
  const email = normalizeEmail(row.email);
  if (email) {
    const byEmail = candidates.find((c) => c.email && c.email === email);
    if (byEmail) return byEmail;
  }
  const digits = phoneDigits(row.phone);
  if (digits.length === 10) {
    const byPhone = candidates.find((c) => c.phone && phoneDigits(c.phone) === digits);
    if (byPhone) return byPhone;
  }
  const name = (row.name || "").trim().toLowerCase();
  if (name) {
    const byName = candidates.filter((c) => c.name.trim().toLowerCase() === name);
    if (byName.length === 1) return byName[0];
    const city = (row.city || "").trim().toLowerCase();
    if (city) {
      const byNameCity = byName.filter((c) => c.city.trim().toLowerCase() === city);
      if (byNameCity.length === 1) return byNameCity[0];
    }
  }
  return null;
}

// Restore workflow fields from a ranked call sheet onto candidates.
// Empty cells never overwrite; an explicit status in the sheet wins.
export function applyCallSheet(candidates, text) {
  let matched = 0;
  const unmatched = [];
  for (const row of callSheetRows(text)) {
    if (!row.name && !row.email && !row.phone) continue;
    const target = matchCallSheetRow(candidates, row);
    if (!target) {
      unmatched.push(row.name || row.email || row.phone);
      continue;
    }
    matched += 1;
    if (WORKFLOW_STATUSES.includes(row["workflow status"])) {
      target.workflow_status = row["workflow status"];
    }
    if (row.notes) target.notes = row.notes;
    const date = parseDate(row["next action date"]);
    if (date) target.next_action_date = date;
  }
  return { matched, unmatched };
}

// Partial candidates from a call sheet alone (exports lost too).
// No screener answers survive in a call sheet, so these score low
// and mostly land in Missing info / Review until re-exported.
export function candidatesFromCallSheet(file) {
  return callSheetRows(file.text)
    .filter((row) => row.name || row.email || row.phone)
    .map((row) => {
      const candidate = emptyCandidate();
      Object.assign(candidate, {
        name: row.name || "",
        email: normalizeEmail(row.email),
        phone: normalizePhone(row.phone),
        job_title: row["job title"] || "",
        city: row.city || "",
        state: (row.state || "").toUpperCase(),
        application_date: parseDate(row["application date"]),
        status: row["imported status"] || "",
        matched_resume: row["matched resume"] || "",
        workflow_status: WORKFLOW_STATUSES.includes(row["workflow status"])
          ? row["workflow status"]
          : "New",
        notes: row.notes || "",
        next_action_date: parseDate(row["next action date"]),
        sources: [file.name],
        flags: ["Rebuilt from call sheet: screener answers not available"],
      });
      candidate.id = candidateId(candidate);
      return candidate;
    });
}

export function queueCounts(candidates) {
  const counts = Object.fromEntries(QUEUES.map((q) => [q, 0]));
  for (const candidate of candidates) {
    if (candidate.queue in counts) counts[candidate.queue] += 1;
  }
  return counts;
}

// Carry workflow status/notes over from a previous board when a newer
// export of the same people is imported (matched by stable id).
export function carryWorkflow(candidates, previousCandidates) {
  const previous = new Map(previousCandidates.map((c) => [c.id, c]));
  let carried = 0;
  for (const candidate of candidates) {
    const old = previous.get(candidate.id);
    if (old && (old.workflow_status !== "New" || old.notes || old.next_action_date)) {
      candidate.workflow_status = old.workflow_status;
      candidate.notes = old.notes;
      candidate.next_action_date = old.next_action_date;
      carried += 1;
    }
  }
  return carried;
}

// Plain-text (.txt/.md) resume matching, same match order as the
// Python resumes.py: CSV resume filename, email in text, phone in
// text, then filename containing the candidate's name. PDF/DOCX stay
// with the CLI in v1 — no parser library is shipped to the browser.
export function matchTextResumes(candidates, resumes) {
  const unmatched = [];
  for (const resume of resumes) {
    const filename = resume.name.toLowerCase();
    let target = candidates.find(
      (c) => c.resume_file && c.resume_file.split(/[\\/]/).pop().toLowerCase() === filename,
    );
    if (!target && resume.text) {
      const emails = new Set(
        [...resume.text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g)].map((m) =>
          normalizeEmail(m[0]),
        ),
      );
      const phones = new Set();
      for (const match of resume.text.matchAll(/[0-9][0-9 .()-]{8,}[0-9]/g)) {
        const digits = phoneDigits(match[0]);
        if (digits.length === 10) phones.add(digits);
      }
      target = candidates.find(
        (c) =>
          (c.email && emails.has(c.email)) ||
          (c.phone && phones.has(phoneDigits(c.phone))),
      );
    }
    if (!target) {
      const stem = resume.name
        .replace(/\.[^.]+$/, "")
        .toLowerCase()
        .replace(/[^a-z]+/g, " ");
      target = candidates.find((c) => {
        const tokens = c.name.toLowerCase().split(/\s+/).filter((t) => t.length > 2);
        return tokens.length > 0 && tokens.every((t) => stem.includes(t));
      });
    }
    if (!target) {
      unmatched.push(resume.name);
    } else {
      target.matched_resume = resume.name;
      if (resume.text && !target.resume_text.includes(resume.text)) {
        target.resume_text = `${target.resume_text}\n${resume.text}`.trim();
      }
    }
  }
  return unmatched;
}

const EXPORT_HEADERS = [
  "Rank",
  "Name",
  "Queue",
  "Score",
  "Workflow status",
  "Phone",
  "Email",
  "City",
  "State",
  "Job title",
  "Application date",
  "Imported status",
  "Next action",
  "Next action date",
  "Notes",
  "Score reasons",
  "Duplicates",
  "Matched resume",
  "Sources",
];

export function candidatesToCsv(candidates) {
  const rows = candidates.map((c, idx) => [
    idx + 1,
    c.name,
    c.queue,
    c.score,
    c.workflow_status,
    c.phone,
    c.email,
    c.city,
    c.state,
    c.job_title,
    c.application_date,
    c.status,
    c.next_action,
    c.next_action_date,
    c.notes,
    c.reasons.join(" | "),
    c.duplicates.join(" | "),
    c.matched_resume,
    (c.sources || []).join(" | "),
  ]);
  return toCsv(EXPORT_HEADERS, rows);
}

export function serializeBoard(board, config) {
  return {
    schema_version: SCHEMA_VERSION,
    exported_at: new Date().toISOString(),
    source: board.source,
    config,
    candidates: board.candidates,
    unmatched_resumes: board.unmatched_resumes || [],
  };
}

// Validate + normalize an imported/restored board. Throws with a
// plain-language message on anything that is not a v1 board; unknown
// candidate fields are dropped, missing ones defaulted.
export function deserializeBoard(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("That file is not a hiring-board backup (expected a JSON object).");
  }
  if (data.schema_version !== SCHEMA_VERSION) {
    throw new Error(
      `Unsupported backup version: ${data.schema_version ?? "missing"} (this board reads version ${SCHEMA_VERSION}).`,
    );
  }
  if (!Array.isArray(data.candidates)) {
    throw new Error("That backup has no candidates list.");
  }
  const config = mergeConfig(data.config);
  const candidates = data.candidates.map((raw) => {
    if (!raw || typeof raw !== "object") throw new Error("Backup contains a malformed candidate.");
    const candidate = emptyCandidate();
    for (const key of Object.keys(candidate)) {
      if (key in raw) candidate[key] = raw[key];
    }
    candidate.screener =
      raw.screener && typeof raw.screener === "object" && !Array.isArray(raw.screener)
        ? Object.fromEntries(
            Object.entries(raw.screener).map(([q, a]) => [String(q), String(a)]),
          )
        : {};
    for (const key of ["duplicates", "reasons", "flags", "sources"]) {
      candidate[key] = Array.isArray(raw[key]) ? raw[key].map(String) : [];
    }
    for (const key of Object.keys(candidate)) {
      if (typeof emptyCandidate()[key] === "string" && typeof candidate[key] !== "string") {
        candidate[key] = candidate[key] == null ? "" : String(candidate[key]);
      }
    }
    candidate.score = Number(candidate.score) || 0;
    if (!WORKFLOW_STATUSES.includes(candidate.workflow_status)) {
      candidate.workflow_status = "New";
    }
    if (!candidate.id) candidate.id = candidateId(candidate);
    return candidate;
  });
  // Re-derive score/queue from the stored config so a hand-edited or
  // stale backup cannot smuggle in a queue the rules would not assign.
  rescoreAll(candidates, config);
  candidates.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return {
    board: {
      candidates,
      source: data.source && typeof data.source === "object" ? data.source : {},
      unmatched_resumes: Array.isArray(data.unmatched_resumes)
        ? data.unmatched_resumes.map(String)
        : [],
    },
    config,
  };
}
