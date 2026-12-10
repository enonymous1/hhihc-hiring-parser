"""Excel workbook + ranked CSV output."""

from __future__ import annotations

import csv
from collections import Counter
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

from .ingest import Candidate
from .resumes import Resume

QUEUES = ("Call now", "Review", "Missing info", "Not eligible")

COLUMNS = (
    ("Score", 8),
    ("Name", 24),
    ("Phone", 16),
    ("Email", 30),
    ("City", 16),
    ("State", 7),
    ("Job title", 26),
    ("Applied", 12),
    ("Queue", 14),
    ("Next action", 44),
    ("Score reasons", 70),
    ("Resume", 26),
    ("Duplicate history", 36),
    ("Status in export", 16),
)

ONBOARDING_ITEMS = (
    "Fingerprint background check",
    "Child abuse/neglect registry search",
    "TB screening",
    "CPR / first aid (hands-on)",
    "DD waiver orientation training + DMAS-approved test (80%)",
    "Competency checklist (within 180 days)",
    "I-9 / W-4",
    "Direct deposit",
)

_HEADER_FILL = PatternFill("solid", fgColor="0B5A4A")
_HEADER_FONT = Font(color="FFFFFF", bold=True)


def sort_candidates(candidates: list[Candidate]) -> list[Candidate]:
    """Deterministic: score desc, then newest application, then name."""
    return sorted(
        candidates,
        key=lambda c: (-c.score, _neg_date(c.application_date), c.name.lower()),
    )


def _neg_date(iso: str) -> tuple[int, ...]:
    if not iso:
        return (0,)
    return tuple(-int(part) for part in iso.split("-"))


def _row(candidate: Candidate) -> list:
    return [
        candidate.score,
        candidate.name,
        candidate.phone,
        candidate.email,
        candidate.city,
        candidate.state,
        candidate.job_title,
        candidate.application_date,
        candidate.queue,
        candidate.next_action,
        " | ".join(candidate.reasons),
        candidate.matched_resume or candidate.resume_file,
        " | ".join(candidate.duplicates),
        candidate.status,
    ]


def _write_sheet(workbook: Workbook, title: str, candidates: list[Candidate]) -> None:
    sheet = workbook.create_sheet(title)
    for index, (header, width) in enumerate(COLUMNS, start=1):
        cell = sheet.cell(row=1, column=index, value=header)
        cell.fill = _HEADER_FILL
        cell.font = _HEADER_FONT
        sheet.column_dimensions[get_column_letter(index)].width = width
    for row_index, candidate in enumerate(candidates, start=2):
        for col_index, value in enumerate(_row(candidate), start=1):
            sheet.cell(row=row_index, column=col_index, value=value)
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = f"A1:{get_column_letter(len(COLUMNS))}{max(len(candidates) + 1, 1)}"
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.page_setup.orientation = "landscape"
    sheet.page_setup.fitToWidth = 1


def write_outputs(
    candidates: list[Candidate],
    unmatched: list[Resume],
    out_dir: str | Path,
    *,
    config: dict,
    input_rows: int,
    duplicates_removed: int,
    resumes_loaded: int,
) -> dict[str, Path]:
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    ordered = sort_candidates(candidates)
    counts = Counter(c.queue for c in ordered)

    workbook = Workbook()
    summary = workbook.active
    summary.title = "Summary"
    summary.column_dimensions["A"].width = 42
    summary.column_dimensions["B"].width = 18
    summary["A1"] = "High Hopes hiring parser — summary"
    summary["A1"].font = Font(bold=True, size=14)
    rows = (
        [
            ("Target hires", config["target_hires"]),
            ("Rows in input CSV", input_rows),
            ("Duplicates removed", duplicates_removed),
            ("Unique candidates", len(ordered)),
            ("Resumes loaded", resumes_loaded),
            ("Resumes matched", resumes_loaded - len(unmatched)),
            ("Unmatched resumes", len(unmatched)),
        ]
        + [(f"Queue: {queue}", counts.get(queue, 0)) for queue in QUEUES]
        + [
            ("", ""),
            ("Note", "Score sorts the call list; humans decide. Confirm every rejection."),
            ("Privacy", "Applicant PII — keep this file private, delete per retention policy."),
        ]
    )
    for index, (label, value) in enumerate(rows, start=3):
        summary.cell(row=index, column=1, value=label)
        summary.cell(row=index, column=2, value=value)

    for queue in QUEUES:
        _write_sheet(workbook, queue, [c for c in ordered if c.queue == queue])
    _write_sheet(workbook, "All candidates", ordered)

    onboarding = workbook.create_sheet("Onboarding checklist")
    headers = ["Name", "Phone", "Email", "Checklist item", "Owner", "Due date", "Status", "Notes"]
    widths = [24, 16, 30, 52, 16, 14, 16, 30]
    for index, (header, width) in enumerate(zip(headers, widths), start=1):
        cell = onboarding.cell(row=1, column=index, value=header)
        cell.fill = _HEADER_FILL
        cell.font = _HEADER_FONT
        onboarding.column_dimensions[get_column_letter(index)].width = width
    row_index = 2
    for candidate in ordered:
        if candidate.queue != "Call now":
            continue
        for item in ONBOARDING_ITEMS:
            values = [candidate.name, candidate.phone, candidate.email, item, "", "", "", ""]
            for col_index, value in enumerate(values, start=1):
                onboarding.cell(row=row_index, column=col_index, value=value)
            row_index += 1
    onboarding.freeze_panes = "A2"
    onboarding.auto_filter.ref = f"A1:H{max(row_index - 1, 1)}"

    unmatched_sheet = workbook.create_sheet("Unmatched resumes")
    for index, (header, width) in enumerate([("File", 40), ("Problem / note", 70)], start=1):
        cell = unmatched_sheet.cell(row=1, column=index, value=header)
        cell.fill = _HEADER_FILL
        cell.font = _HEADER_FONT
        unmatched_sheet.column_dimensions[get_column_letter(index)].width = width
    for index, resume in enumerate(unmatched, start=2):
        unmatched_sheet.cell(row=index, column=1, value=resume.path.name)
        unmatched_sheet.cell(
            row=index,
            column=2,
            value=resume.error or "No candidate matched by filename, email, or phone",
        )
    unmatched_sheet.freeze_panes = "A2"

    workbook_path = out_dir / "hiring-call-sheet.xlsx"
    workbook.save(workbook_path)

    csv_path = out_dir / "ranked-candidates.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow([header for header, _ in COLUMNS])
        for candidate in ordered:
            writer.writerow(_row(candidate))
    return {"workbook": workbook_path, "csv": csv_path}
