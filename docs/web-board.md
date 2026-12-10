# Web hiring board (GitHub Pages)

The board in `web/` is the browser version of the CLI: drop in one
or more Indeed candidate CSVs and work the same scored queues, with
statuses, notes, next-action dates, and exports. It exists so a
hiring manager can use the tool without installing Python.

## Multiple exports, merging, and rebuilding after loss

- Import accepts several CSVs at once; dedupe runs across all of
  them together (newest application wins, duplicate history kept),
  and each candidate records the export files they appeared in
  (`sources`, shown as "Seen in:" and exported in the ranked CSV).
- Importing while a board is loaded **merges by default**: new
  people are added, duplicates merged, and existing
  status/notes/next-action dates are never overwritten. **Replace
  board** starts a new hiring round (status/notes still carry over
  for people who reappear). The source panel lists every file in
  the board with its row count and column mapping, so what is
  merged in is always visible.
- **Rebuild after loss:** re-import the original export CSVs and
  the pool, scores, queues, and screener answers re-derive
  deterministically. Human work (status/notes/dates) comes back by
  also dropping in the last ranked call-sheet CSV — the board
  recognizes its own export by its headers and restores workflow
  fields matched by email, then phone, then name+city; unmatched
  rows are reported and empty cells never blank existing work. A
  call sheet on its own rebuilds a partial pool (people + workflow,
  no screener answers, flagged on each candidate). The JSON backup
  remains the only lossless copy.

## Privacy model — read this before using real data

- **Candidate data never leaves the browser.** Parsing, dedupe,
  scoring, saving, and export all run locally. The page ships a
  Content-Security-Policy with `connect-src 'none'`, loads no CDN,
  fonts, or analytics, and `scripts/build_site.py` fails the build if
  any external resource sneaks in. Verify it yourself: open DevTools →
  Network, then import a CSV — no requests are made.
- **The tool itself is public.** GitHub Pages serves the code (and the
  fictional sample) to anyone with the link; the page is `noindex`
  but not access-controlled. That is "private data, public tool," not
  a private system. Browser extensions and anyone with access to the
  computer are outside this model.
- **Saving is opt-in and off by default.** "Remember this board on
  this device" stores the board in IndexedDB in that browser profile
  only. Turn it on only on a computer you control. "Clear all data"
  deletes both the on-screen board and the saved copy.
- **Exports contain contact details.** Ranked CSV and JSON backups
  are for the hiring team only; store them somewhere private and
  delete non-hired applicant data per your retention policy.
- Candidate-controlled text is inserted with `textContent` only
  (never `innerHTML`), and CSV exports prefix formula-looking cells
  (`=`, `+`, `-`, `@`) so a crafted application cannot run a
  spreadsheet formula on the reviewer's machine.

If/when this becomes a real staff system, move the same static files
behind the staff login (e.g. `staff.hhihc.org`) and keep Pages as the
sample/demo. Do not add analytics or a backend to the Pages version.

## Layout

```
web/
  index.html            page shell + CSP
  css/app.css           Light/Dark/Auto theming (brand teal)
  js/theme.js           theme mode, applied before first paint
  js/app.js             UI shell (DOM, IndexedDB, downloads)
  js/sample-data.js     GENERATED fictional sample (embedded)
  js/core/              framework-free logic, no DOM, no network
    config.js           defaults mirroring the Python config
    csv.js              CSV parse/write + formula guard
    normalize.js        names/phones/emails/dates/locations
    ingest.js           column aliases, candidates, dedupe
    scoring.js          transparent scoring + queues
    board.js            process/export/state schema v1
tests_js/core.test.mjs  Node tests, incl. sample parity with Python
scripts/build_site.py   assemble _site/, enforce no-external-resources
scripts/make_sample_js.py  regenerate the embedded sample
```

The core modules are deliberately DOM-free and dependency-free so
they can be lifted into another app unchanged (see below). Candidate
objects use the same snake_case fields as the Python `Candidate`
dataclass, plus `id`, `workflow_status`, `notes`, and
`next_action_date`.

## State schema v1

JSON backup / IndexedDB / future server import:

```json
{
  "schema_version": 1,
  "exported_at": "ISO timestamp",
  "source": { "file_name": "...", "input_rows": 30,
              "duplicates_removed": 2, "mapping": {},
              "screener_headers": [], "imported_at": "...",
              "files": [{ "file_name": "...", "input_rows": 30,
                          "mapping": {}, "screener_headers": [] }] },
  "config": { "...same shape as config.example.json..." },
  "candidates": [ { "id": "cand-…", "name": "…", "queue": "Call now",
                    "score": 92, "reasons": ["+20 …"],
                    "screener": {}, "workflow_status": "New",
                    "notes": "", "next_action_date": "",
                    "sources": ["job.csv", "event.csv"] } ],
  "unmatched_resumes": []
}
```

On restore, score/queue are re-derived from the stored config, so a
hand-edited backup cannot smuggle in a queue the rules would not
assign. Re-importing a newer Indeed export carries
status/notes/next-action date over by the candidate's stable `id`
(hash of email, else phone, else name+date).

## Parity with the CLI

The fictional sample is the shared fixture: 30 rows → 28 unique,
queues Call now 8 / Review 10 / Missing info 5 / Not eligible 5, in
both implementations, asserted by `tests/test_parser.py` and
`tests_js/core.test.mjs`. `tests/test_web.py` additionally asserts
the JS default config equals the Python one and that the embedded
sample matches `sample/candidates.csv`. If you change scoring,
aliases, or config in one implementation, change the other and let
the fixture prove it.

Known v1 differences from the CLI: only plain-text (`.txt`/`.md`)
resumes are matched in the browser (PDF/DOCX extraction stays with
the CLI — no parser library is shipped), and exports are CSV/JSON
rather than an Excel workbook.

## Folding into workspace-monitor / hhihc-staff later

Two supported paths, in order of preference:

1. **Embed the board in the Flask HR section.** Copy `web/js/core/`
   into the app's static files, render the board shell from a
   template behind the existing login/roles, and keep parsing
   client-side. Only candidates the team shortlists get POSTed to
   the server, so bulk applicant PII never touches the server or its
   database. Add a `candidates` table keyed by the board `id`, with
   `job_id` referencing `job_postings`, `score`, `reasons` (JSON),
   `screener` (JSON), `workflow_status`, `notes`,
   `next_action_date`, and an audit-log row per status change.
2. **Server-side import with the Python pipeline.** Accept the board
   JSON backup (schema v1) or the raw Indeed CSV in Flask and run
   `hhihc_hiring_parser.pipeline` — same scoring, already tested.
   This puts applicant PII on the server, so it needs the staff
   portal's auth, backups, and retention rules first.

Either way, keep the sample-parity tests running so the embedded
copy cannot silently drift from the CLI.

## Publishing

Pushing to `main` with changes under `web/` runs
`.github/workflows/pages.yml` (validate → build → deploy as separate
jobs). One-time setup after the first push: repo Settings → Pages →
Build and deployment → Source: **GitHub Actions**. Note that Pages
sites are public even from a private repo (without GitHub Enterprise
access controls) — fine for this design, since only code and
fictional data are published, but do not commit real applicant data
to "test" it; `.gitignore` already blocks CSV/XLSX/PDF/DOCX and
board backups.
