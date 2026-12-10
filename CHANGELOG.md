# Changelog

## 0.3.1 — 2026-12-10

Web board polish: sortable column headers and themed scrollbars.

- Score, Candidate, Queue, Status, and Next action headers are
  clickable (click again to reverse; arrow + `aria-sort` on the
  active column). Queue sorts in priority order, Status in workflow
  order, missing dates always last, ties by score then name. The
  Sort dropdown gains Queue/Status and stays in sync both ways
  (application date remains dropdown-only — it has no column).
  Contact is deliberately not sortable.
- Thin themed scrollbars across the page, table, dialog, and resume
  text, following Light/Dark/Auto (standard `scrollbar-color` plus
  `::-webkit-scrollbar` for Chrome/Edge/Safari).

## 0.3.0 — 2026-12-10

Web board: multi-export import, merge, and rebuild-after-loss.

- Import accepts multiple CSVs at once (picker or drag-drop);
  dedupe runs across all files together, each candidate records
  which export files they appeared in ("Seen in:" in the detail
  view, `Sources` column in the ranked export), and the source
  panel lists per-file row counts and per-file column mapping.
- Import mode: **Merge into current board** (default; adds new
  people, merges duplicates, never overwrites status/notes) or
  **Replace board** for a new hiring round. Loading the fictional
  sample over a real board now asks first.
- A ranked call-sheet CSV exported from the board is recognized on
  import and restores workflow status/notes/next-action dates onto
  the pool (matched by email, then phone, then name+city; unmatched
  rows are reported, empty cells never blank existing work). So a
  lost board rebuilds from the original export CSVs + the last call
  sheet dropped in together; a call sheet alone rebuilds a partial
  pool flagged as missing screener answers. JSON backup remains the
  only lossless copy, and the export section now says so.

## 0.2.1 — 2026-12-10

- Web board: column-mapping section redesigned for readability —
  recognized columns as labeled pills (friendly field name ← CSV
  header) under a "Recognized columns" heading, screener questions
  as a numbered card list with a count, a one-line explanation of
  how mapping works, and a visible warning when no name or phone
  column was recognized.

## 0.2.0 — 2026-12-10

Client-side web hiring board for GitHub Pages (`web/`), sharing the
CLI's scoring so a hiring manager needs no Python install.

- Drag-and-drop Indeed CSV import (or the built-in fictional sample),
  deduped/scored queues (Call now / Review / Missing info / Not
  eligible), search/status filter/sort, candidate detail with
  screener answers and per-point score reasons.
- Workflow actions: status (New → Hired / Rejected (confirmed) / …),
  notes, next-action dates, bulk status for selected candidates,
  tel/mailto links. No messages or rejections are sent.
- Plain-text (.txt/.md) resume matching in the browser (PDF/DOCX
  remains CLI-only); unmatched resumes listed, never guessed.
- Exports: ranked CSV (all or current view, spreadsheet
  formula-injection guarded) and a versioned JSON board backup that
  can be restored on another computer; re-importing a newer export
  carries status/notes over by stable candidate id.
- Privacy by construction: no CDN/fonts/analytics, CSP
  `connect-src 'none'`, candidate text via `textContent` only, and
  `scripts/build_site.py` fails on any external resource. Saving on
  the device (IndexedDB) is opt-in, off by default, with a
  clear-all-data control. The Pages site itself is public code +
  fictional sample, `noindex`.
- Framework-free core modules (`web/js/core/`) with candidate fields
  matching the Python dataclass, ready to embed in a future
  workspace-monitor / hhihc-staff HR section; see
  `docs/web-board.md` for the fold-in paths and state schema v1.
- Light/Dark/Auto theme, HHIHC teal. Pages workflow split
  validate → build → deploy; Node core tests + sample/config parity
  tests in CI (sample queues 8/10/5/5 in both implementations).

## 0.1.0 — 2026-12-10

Initial local-only hiring parser prototype for the Roanoke hiring push.

- Indeed-style candidate CSV ingest with tolerant column-alias mapping
  (mapping + screener columns printed on every run).
- Resume folder parsing (PDF via pypdf, DOCX via stdlib zip/XML, TXT),
  matched to candidates by CSV filename, email, phone, then filename;
  unmatched resumes listed separately, never guessed.
- Normalization (phone to +1 format, email, dates, city/state) and
  dedupe across postings keeping the newest application with duplicate
  history recorded.
- Transparent 0–100 scoring with per-point reasons (location, shifts,
  experience, CPR/first aid, transportation, start/hours; weights in
  config). Queues: Call now / Review / Missing info / Not eligible.
  Required-screener failures are flagged for human confirmation; the
  tool never sends rejections or messages.
- Excel workbook (Summary, per-queue sheets, All candidates, Onboarding
  checklist, Unmatched resumes) with frozen panes/filters, plus a
  ranked CSV. Deterministic ordering.
- Fictional sample (30 rows incl. 2 duplicates, 6 resumes) and
  `--sample` mode. No network calls, no telemetry; real applicant
  data is git-ignored and must never be committed.
- CI (ruff + pytest, Python 3.11/3.12).
