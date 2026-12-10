# hhihc-hiring-parser

Local-only parser for High Hopes In-Home Care hiring: turn an Indeed
candidate CSV export (plus downloaded resumes) into a ranked, deduped
call sheet so a small team can work ~20 Roanoke hires without reading
every application cold. Two front ends, same scoring: a Python CLI
(Excel call sheet) and a client-side web hiring board for GitHub Pages
(`web/`, see [docs/web-board.md](docs/web-board.md)).

**Privacy first:** everything runs on your own PC / in your own
browser. No network calls with candidate data, no telemetry, no
server, no scraping Indeed, no automated logins. Applicant files never
leave the machine. Real applicant data must **never** be committed to
this repo — `.gitignore` excludes `input/`, `output/`, `resumes/`,
board backups, and stray CSV/XLSX/PDF/DOCX files; only the fictional
sample under `sample/` is tracked. Keep outputs private and delete
non-hired applicant data per your retention policy.

## What it does

1. Reads an Indeed-style candidate CSV, tolerating varied column
   names/order (alias mapping is printed on every run; unmapped columns
   are treated as screener questions).
2. Normalizes names, phones (`+1…`), emails, dates, city/state.
3. Dedupes across postings/events by phone/email/name, keeping the
   newest application and recording duplicate history.
4. Extracts resume text (PDF, DOCX, TXT) and matches resumes to
   candidates by CSV filename, email, phone, then filename.
   Unmatched resumes are listed separately — never guessed.
5. Scores each candidate 0–100 **transparently, with per-point reasons**
   (Roanoke-area location 20, shift match 25, relevant experience 25,
   CPR/first aid 10, transportation 10, start/hours 10; weights in
   config). No black-box ranking, no protected characteristics.
6. Sorts into queues: **Call now / Review / Missing info / Not
   eligible**. Required-screener failures (under 18, not authorized,
   outside area, no matching shift, unwilling background check) go to
   Not eligible **for human confirmation** — the tool never sends
   rejections or messages.
7. Writes an Excel workbook (Summary, per-queue sheets, All candidates,
   Onboarding checklist, Unmatched resumes) and a ranked CSV.

## Web hiring board (no install)

The board in `web/` is published to GitHub Pages by
`.github/workflows/pages.yml`: drop in one or more Indeed CSVs
(overlaps deduped across files; later imports merge into the board
by default), work the Call now / Review / Missing info / Not
eligible queues with statuses, notes, and next-action dates, then
export a ranked CSV or a JSON backup. A lost board rebuilds from
the original exports plus the last ranked call sheet, which the
board recognizes on import to restore statuses/notes. A fictional sample is built in so you can try it before
trusting it with a real export. Candidate data is parsed in the
browser only (CSP `connect-src 'none'`, no CDN/analytics); saving on
the device is opt-in and off by default. Plain-text resumes only in
the browser — PDF/DOCX stays with the CLI below. Architecture,
privacy model, and how this folds into a future staff portal:
[docs/web-board.md](docs/web-board.md).

Run it locally (one line each):

```powershell
python scripts/build_site.py --out _site
```

```powershell
python -m http.server 8000 --directory _site
```

Then open `http://localhost:8000` (if that port is taken, use the next
free one in both places). One-time after the first push:
repo Settings → Pages → Source: **GitHub Actions**.

## Install and run the CLI (Windows PowerShell, one line each)

```powershell
py -m venv .venv
```

```powershell
.venv\Scripts\Activate.ps1
```

```powershell
pip install -e .
```

Run the bundled fictional sample end to end:

```powershell
hhihc-hiring-parser parse --sample --out output
```

Run real data (put the Indeed export and resumes in `input\` first):

```powershell
hhihc-hiring-parser parse --input input\candidates.csv --resumes input\resumes --config config.example.json --out output
```

`python -m hhihc_hiring_parser parse --sample` works too. Open
`output\hiring-call-sheet.xlsx` and start with the **Call now** sheet.

## Getting the Indeed CSV

In the Indeed Employer Dashboard: open the job → **Candidates** tab →
select candidates → **Export candidates**. Notes:

- Export can be gated by account eligibility and requires two-factor
  authentication on the employer account — confirm the button exists
  *before* the hiring event.
- The CSV may not include resumes or screener answers depending on
  account/features. Download resumes separately into a folder and pass
  `--resumes`; screener answers in the CSV are picked up automatically
  as extra columns.
- Indeed Hiring Events already handles screening questions, interview
  slots, invites, and reminders — this tool starts after the export.

## Tuning config

Copy `config.example.json` to `config.json` and edit: `localities`
(Roanoke-area towns), `needed_shifts`, scoring `weights`, queue
`thresholds`, `required_rules` (which screeners are deal-breakers), and
`target_hires`. Defaults are Roanoke-ready, so the sample runs with no
config at all. Keep required rules objective and job-related; review
them for adverse impact, and have a human confirm every rejection.

## Sample data

`sample/candidates.csv` (30 fictional rows incl. 2 duplicates) and
`sample/resumes/` (6 fictional resumes, 1 deliberately unmatched) use
invented names, `example.org` emails, and 555 phone numbers. Expected
sample result: 28 unique candidates — Call now 8, Review 10, Missing
info 5, Not eligible 5. Regenerate with `python scripts/make_sample.py`.

## Limitations

- Column mapping is alias-based; a real Indeed export with unusual
  headers may need new aliases in `hhihc_hiring_parser/ingest.py`
  (the printed mapping shows what matched).
- Resume signal extraction is keyword-based and only as good as the
  text; scanned-image PDFs have no extractable text and are flagged.
- Scores sort the call list; they are not hiring decisions.
- The onboarding checklist (fingerprint background check, registry
  search, TB, CPR/first aid, DD orientation + test, competency
  checklist, I-9/W-4, direct deposit) is the Virginia DD-waiver
  baseline — verify it against agency licensing/policy before use.

## Development

```powershell
pip install -e ".[test]"
```

```powershell
ruff check hhihc_hiring_parser tests scripts
```

```powershell
python -m pytest -q
```

Web board core tests (Node 20+, no dependencies to install):

```powershell
node --test "tests_js/*.test.mjs"
```

After regenerating the fictional sample, refresh the board's embedded
copy with `python scripts/make_sample_js.py` (a test fails if it is
stale). Scoring/config changes must land in both the Python package
and `web/js/core/` — the sample queues (8/10/5/5) are the parity
fixture both suites assert.

MIT licensed. See `CHANGELOG.md`, `docs/workflows.md`, and
`docs/web-board.md`.
