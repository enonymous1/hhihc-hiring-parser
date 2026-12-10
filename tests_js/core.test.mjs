// Core parity + safety tests. Run: node --test tests_js/
// All data fictional. The sample expectations (28 unique, queues
// 8/10/5/5) are the same fixture the Python suite asserts, keeping
// the CLI and the web board scoring identically.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  applyCallSheet,
  carryWorkflow,
  candidatesToCsv,
  deserializeBoard,
  isCallSheet,
  matchTextResumes,
  mergeBoards,
  processCsvText,
  processCsvTexts,
  queueCounts,
  serializeBoard,
} from "../web/js/core/board.js";
import { DEFAULT_CONFIG } from "../web/js/core/config.js";
import { guardFormula, parseCsv, toCsv } from "../web/js/core/csv.js";
import { dedupe, mapColumns, readCandidatesCsv } from "../web/js/core/ingest.js";
import { normalizeName, normalizePhone, parseDate, splitLocation } from "../web/js/core/normalize.js";
import { detectShifts } from "../web/js/core/scoring.js";
import { SAMPLE_CSV } from "../web/js/sample-data.js";

test("csv parser: BOM, CRLF, quoted commas/quotes/newlines", () => {
  const rows = parseCsv('﻿Name,Note\r\n"Doe, Jane","said ""hi""\nthen left"\r\nBob,plain\n');
  assert.deepEqual(rows[0], ["Name", "Note"]);
  assert.deepEqual(rows[1], ["Doe, Jane", 'said "hi"\nthen left']);
  assert.deepEqual(rows[2], ["Bob", "plain"]);
  assert.throws(() => parseCsv('"unterminated'), /unterminated/);
});

test("csv export guards spreadsheet formulas", () => {
  assert.equal(guardFormula("=SUM(A1:A2)"), "'=SUM(A1:A2)");
  assert.equal(guardFormula("+1234"), "'+1234");
  assert.equal(guardFormula("normal"), "normal");
  const csv = toCsv(["Name"], [["=cmd"], ['a,"b"']]);
  assert.ok(csv.includes("'=cmd"));
  assert.ok(csv.includes('"a,""b"""'));
});

test("normalize mirrors the Python helpers", () => {
  assert.equal(normalizePhone("(540) 555-0101"), "+15405550101");
  assert.equal(normalizePhone("123"), "");
  assert.equal(normalizeName("DOE, JANE"), "Jane Doe");
  assert.equal(parseDate("12/09/2026"), "2026-12-09");
  assert.equal(parseDate("Dec 9, 2026"), "2026-12-09");
  assert.equal(parseDate("not a date"), "");
  assert.deepEqual(splitLocation("Roanoke, VA"), ["Roanoke", "VA"]);
});

test("column alias mapping tolerates varied headers", () => {
  const mapping = mapColumns(["Full Name", "E-mail", "Mobile", "City", "State", "Applied", "Q1"]);
  assert.equal(mapping.name, "Full Name");
  assert.equal(mapping.phone, "Mobile");
  assert.equal(mapping.application_date, "Applied");
});

test("sample parity with the Python pipeline", () => {
  const board = processCsvText(SAMPLE_CSV, DEFAULT_CONFIG, "sample");
  assert.equal(board.source.input_rows, 30);
  assert.equal(board.source.duplicates_removed, 2);
  assert.equal(board.candidates.length, 28);
  assert.deepEqual(queueCounts(board.candidates), {
    "Call now": 8,
    Review: 10,
    "Missing info": 5,
    "Not eligible": 5,
  });
  const top = board.candidates[0];
  assert.equal(top.name, "Alicia Grant");
  assert.equal(top.score, 100);
  assert.equal(top.queue, "Call now");
  // Every candidate carries transparent per-point reasons.
  for (const candidate of board.candidates) assert.ok(candidate.reasons.length >= 6);
});

test("embedded sample matches the canonical CSV on disk", () => {
  const onDisk = readFileSync(new URL("../sample/candidates.csv", import.meta.url), "utf8");
  assert.equal(SAMPLE_CSV, onDisk);
});

test("required screener failure lands in Not eligible for a human", () => {
  const csv =
    "Candidate Name,Email,Phone Number,Location,Are you 18 or older?,Which shifts can you work?\n" +
    "Young One,young@example.org,540-555-0199,\"Roanoke, VA\",No,Days\n";
  const board = processCsvText(csv, DEFAULT_CONFIG);
  assert.equal(board.candidates[0].queue, "Not eligible");
  assert.match(board.candidates[0].next_action, /Human confirms/);
});

test("dedupe keeps newest and records history", () => {
  const { candidates } = readCandidatesCsv(
    "Name,Email,Application Date,Job Title,Status\n" +
      "Jane Doe,jane@example.org,2026-10-01,DSP,No-show\n" +
      "Jane Doe,jane@example.org,2026-12-01,DSP,New\n",
  );
  const { candidates: kept, removed } = dedupe(candidates);
  assert.equal(removed, 1);
  assert.equal(kept[0].application_date, "2026-12-01");
  assert.match(kept[0].duplicates[0], /No-show/);
});

test("detectShifts: flexible counts as all shifts", () => {
  assert.deepEqual([...detectShifts("open availability")].sort(), [
    "days",
    "evenings",
    "overnights",
    "weekends",
  ]);
});

test("text resumes match by email; unmatched are listed, not guessed", () => {
  const board = processCsvText(SAMPLE_CSV, DEFAULT_CONFIG);
  const unmatched = matchTextResumes(board.candidates, [
    { name: "whoever.txt", text: "Contact: alicia.grant@example.org\nCPR certified" },
    { name: "stranger.txt", text: "No contact details at all." },
  ]);
  const alicia = board.candidates.find((c) => c.name === "Alicia Grant");
  assert.equal(alicia.matched_resume, "whoever.txt");
  assert.deepEqual(unmatched, ["stranger.txt"]);
});

test("board JSON round-trips and re-derives queues", () => {
  const board = processCsvText(SAMPLE_CSV, DEFAULT_CONFIG, "sample");
  board.candidates[0].workflow_status = "Called";
  board.candidates[0].notes = "Left voicemail";
  board.candidates[0].queue = "Not eligible"; // tampered; must be re-derived
  const restored = deserializeBoard(JSON.parse(JSON.stringify(serializeBoard(board, DEFAULT_CONFIG))));
  assert.equal(restored.board.candidates.length, 28);
  const alicia = restored.board.candidates.find((c) => c.name === "Alicia Grant");
  assert.equal(alicia.workflow_status, "Called");
  assert.equal(alicia.notes, "Left voicemail");
  assert.equal(alicia.queue, "Call now");
  assert.throws(() => deserializeBoard({ schema_version: 99, candidates: [] }), /Unsupported/);
  assert.throws(() => deserializeBoard(null), /not a hiring-board backup/);
});

test("re-import carries workflow by stable id", () => {
  const first = processCsvText(SAMPLE_CSV, DEFAULT_CONFIG);
  first.candidates[0].workflow_status = "Interview booked";
  const second = processCsvText(SAMPLE_CSV, DEFAULT_CONFIG);
  const carried = carryWorkflow(second.candidates, first.candidates);
  assert.equal(carried, 1);
  assert.equal(second.candidates[0].workflow_status, "Interview booked");
});

test("ranked CSV export has one row per candidate plus header", () => {
  const board = processCsvText(SAMPLE_CSV, DEFAULT_CONFIG);
  const lines = candidatesToCsv(board.candidates).trim().split("\r\n");
  assert.equal(lines.length, 29);
  assert.match(lines[0], /^Rank,Name,Queue,Score/);
});

function splitSample() {
  const lines = SAMPLE_CSV.split("\r\n");
  const head = lines[0];
  return {
    first: [head, ...lines.slice(1, 16)].join("\r\n"),
    second: [head, ...lines.slice(10)].join("\r\n"),
  };
}

test("multi-file import dedupes across files and tracks sources", () => {
  const { first, second } = splitSample();
  const { board, report } = processCsvTexts(
    [
      { name: "job.csv", text: first },
      { name: "event.csv", text: second },
    ],
    DEFAULT_CONFIG,
  );
  assert.equal(report.export_files, 2);
  assert.equal(board.candidates.length, 28);
  assert.deepEqual(queueCounts(board.candidates), {
    "Call now": 8,
    Review: 10,
    "Missing info": 5,
    "Not eligible": 5,
  });
  const alicia = board.candidates.find((c) => c.name === "Alicia Grant");
  assert.deepEqual(alicia.sources.sort(), ["event.csv", "job.csv"]);
  assert.equal(board.source.files.length, 2);
  assert.equal(board.source.input_rows, report.input_rows);
});

test("mergeBoards adds new people, dedupes overlap, keeps workflow", () => {
  const { first, second } = splitSample();
  const current = processCsvTexts([{ name: "job.csv", text: first }], DEFAULT_CONFIG).board;
  const worked = current.candidates[0];
  worked.workflow_status = "Interview booked";
  worked.notes = "Tuesday 10am";
  const incoming = processCsvTexts([{ name: "event.csv", text: second }], DEFAULT_CONFIG).board;
  const { board, report } = mergeBoards(current, incoming, DEFAULT_CONFIG);
  assert.equal(board.candidates.length, 28);
  assert.ok(report.added > 0);
  assert.ok(report.duplicates_merged > 0);
  const survivor = board.candidates.find((c) => c.id === worked.id);
  assert.equal(survivor.workflow_status, "Interview booked");
  assert.equal(survivor.notes, "Tuesday 10am");
  assert.deepEqual(board.source.files.map((f) => f.file_name), ["job.csv", "event.csv"]);
});

test("call sheet is recognized and restores workflow onto a rebuilt pool", () => {
  const board = processCsvText(SAMPLE_CSV, DEFAULT_CONFIG, "sample");
  board.candidates[0].workflow_status = "Hired";
  board.candidates[0].notes = "Starts Monday";
  board.candidates[0].next_action_date = "2026-12-15";
  const sheet = candidatesToCsv(board.candidates);
  assert.equal(isCallSheet(sheet), true);
  assert.equal(isCallSheet(SAMPLE_CSV), false);

  const { first, second } = splitSample();
  const rebuilt = processCsvTexts(
    [
      { name: "job.csv", text: first },
      { name: "event.csv", text: second },
      { name: "hiring-call-sheet.csv", text: sheet },
    ],
    DEFAULT_CONFIG,
  );
  assert.equal(rebuilt.report.call_sheets, 1);
  assert.equal(rebuilt.report.workflow_restored, 28);
  const alicia = rebuilt.board.candidates.find((c) => c.name === "Alicia Grant");
  assert.equal(alicia.workflow_status, "Hired");
  assert.equal(alicia.notes, "Starts Monday");
  assert.equal(alicia.next_action_date, "2026-12-15");
  assert.equal(alicia.queue, "Call now");
});

test("call-sheet-only rebuild keeps people and workflow, flags missing screeners", () => {
  const board = processCsvText(SAMPLE_CSV, DEFAULT_CONFIG, "sample");
  board.candidates[0].workflow_status = "Called";
  const sheet = candidatesToCsv(board.candidates);
  const { board: rebuilt, report } = processCsvTexts(
    [{ name: "call-sheet.csv", text: sheet }],
    DEFAULT_CONFIG,
  );
  assert.equal(report.rebuilt_from_call_sheet, true);
  assert.equal(rebuilt.candidates.length, 28);
  const alicia = rebuilt.candidates.find((c) => c.name === "Alicia Grant");
  assert.equal(alicia.workflow_status, "Called");
  assert.equal(alicia.phone, "+15405550101");
  assert.ok(alicia.flags.some((f) => f.includes("Rebuilt from call sheet")));
});

test("applyCallSheet reports unmatched rows and never blanks workflow", () => {
  const board = processCsvText(SAMPLE_CSV, DEFAULT_CONFIG, "sample");
  board.candidates[0].notes = "keep me";
  const sheet =
    "Rank,Name,Queue,Score,Workflow status,Phone,Email,City,State,Job title,Application date,Imported status,Next action,Next action date,Notes,Score reasons,Duplicates,Matched resume,Sources\n" +
    "1,Alicia Grant,Call now,100,Called,,alicia.grant@example.org,Roanoke,VA,,,,,,,,\n" +
    "2,Ghost Person,Review,50,Called,,ghost@example.org,Roanoke,VA,,,,,,,,\n";
  const result = applyCallSheet(board.candidates, sheet);
  assert.equal(result.matched, 1);
  assert.deepEqual(result.unmatched, ["Ghost Person"]);
  assert.equal(board.candidates[0].workflow_status, "Called");
  assert.equal(board.candidates[0].notes, "keep me");
});
