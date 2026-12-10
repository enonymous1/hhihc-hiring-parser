// Board-level operations: CSV -> scored board, plain-text resume
// matching, CSV/JSON export, and the versioned state schema used for
// local saving and backup files.
//
// State schema v1 (JSON export / IndexedDB / future Flask import):
// {
//   schema_version: 1,
//   exported_at: ISO string,
//   source: { file_name, input_rows, duplicates_removed, mapping,
//             screener_headers, imported_at },
//   config: { ...DEFAULT_CONFIG shape },
//   candidates: [ candidate objects, snake_case fields matching the
//                 Python Candidate dataclass, plus id /
//                 workflow_status / notes / next_action_date ],
//   unmatched_resumes: [file names]
// }

import { mergeConfig } from "./config.js";
import { toCsv } from "./csv.js";
import { candidateId, dedupe, emptyCandidate, readCandidatesCsv } from "./ingest.js";
import { normalizeEmail, phoneDigits } from "./normalize.js";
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

export function processCsvText(text, config, sourceName = "") {
  const { candidates, mapping, screenerHeaders } = readCandidatesCsv(text);
  const inputRows = candidates.length;
  const { candidates: unique, removed } = dedupe(candidates);
  rescoreAll(unique, config);
  unique.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return {
    candidates: unique,
    source: {
      file_name: sourceName,
      input_rows: inputRows,
      duplicates_removed: removed,
      mapping,
      screener_headers: screenerHeaders,
      imported_at: new Date().toISOString(),
    },
    unmatched_resumes: [],
  };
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
    for (const key of ["duplicates", "reasons", "flags"]) {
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
