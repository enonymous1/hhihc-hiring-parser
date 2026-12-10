# Changelog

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
