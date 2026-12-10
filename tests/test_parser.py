"""Unit + end-to-end tests. All data fictional."""

from __future__ import annotations

import csv
import json
from pathlib import Path

from openpyxl import load_workbook

from hhihc_hiring_parser.config import load_config
from hhihc_hiring_parser.ingest import Candidate, dedupe, map_columns, read_candidates_csv
from hhihc_hiring_parser.normalize import (
    normalize_email,
    normalize_name,
    normalize_phone,
    parse_date,
    split_location,
)
from hhihc_hiring_parser.pipeline import run_pipeline
from hhihc_hiring_parser.resumes import extract_text, load_resumes, match_resumes
from hhihc_hiring_parser.scoring import assign_queue, detect_shifts, score_candidate

ROOT = Path(__file__).resolve().parent.parent
SAMPLE = ROOT / "sample"


def test_normalize_phone_variants():
    assert normalize_phone("(540) 555-0101") == "+15405550101"
    assert normalize_phone("1-540-555-0101") == "+15405550101"
    assert normalize_phone("5405550101") == "+15405550101"
    assert normalize_phone("123") == ""
    assert normalize_phone("") == ""


def test_normalize_name_email_date_location():
    assert normalize_name("DOE, JANE") == "Jane Doe"
    assert normalize_name("  jane   doe ") == "Jane Doe"
    assert normalize_email(" Jane.Doe@Example.ORG ") == "jane.doe@example.org"
    assert parse_date("12/09/2026").isoformat() == "2026-12-09"
    assert parse_date("2026-12-09").isoformat() == "2026-12-09"
    assert parse_date("not a date") is None
    assert split_location("Roanoke, VA") == ("Roanoke", "VA")
    assert split_location("Salem") == ("Salem", "")


def test_column_alias_mapping_varied_headers():
    mapping = map_columns(["Full Name", "E-mail", "Mobile", "City", "State", "Applied", "Q1"])
    assert mapping["name"] == "Full Name"
    assert mapping["phone"] == "Mobile"
    assert mapping["city"] == "City"
    assert mapping["application_date"] == "Applied"


def test_dedupe_keeps_newest_and_records_history():
    older = Candidate(
        name="Jane Doe",
        email="jane@example.org",
        phone="+15405550101",
        application_date="2026-10-01",
        job_title="DSP",
        status="No-show",
    )
    newer = Candidate(
        name="Jane Doe",
        email="jane@example.org",
        phone="+15405550101",
        application_date="2026-12-01",
        job_title="DSP",
    )
    other = Candidate(name="John Roe", email="john@example.org", application_date="2026-12-02")
    kept, removed = dedupe([older, newer, other])
    assert removed == 1
    assert len(kept) == 2
    survivor = next(c for c in kept if c.name == "Jane Doe")
    assert survivor.application_date == "2026-12-01"
    assert "No-show" in survivor.duplicates[0]


def test_resume_extraction_all_formats():
    txt = extract_text(SAMPLE / "resumes" / "alicia-grant.txt")
    assert "Alicia Grant" in txt
    docx = extract_text(SAMPLE / "resumes" / "marcus-bell.docx")
    assert "Marcus Bell" in docx and "CNA" in docx
    pdf = extract_text(SAMPLE / "resumes" / "priya-nair.pdf")
    assert "Priya Nair" in pdf


def test_resume_matching_and_unmatched():
    candidates, _, _ = read_candidates_csv(SAMPLE / "candidates.csv")
    candidates, _ = dedupe(candidates)
    resumes = load_resumes(SAMPLE / "resumes")
    unmatched = match_resumes(candidates, resumes)
    assert len(resumes) == 6
    assert [r.path.name for r in unmatched] == ["unmatched-person.txt"]
    alicia = next(c for c in candidates if c.name == "Alicia Grant")
    assert alicia.matched_resume == "alicia-grant.txt"
    jordan = next(c for c in candidates if c.name == "Jordan Ellis")
    assert jordan.matched_resume == "jordan-ellis.docx"  # matched by filename/name


def test_detect_shifts():
    assert detect_shifts("Evenings and weekends") == {"evenings", "weekends"}
    assert "overnights" in detect_shifts("overnight shift only")
    assert detect_shifts("flexible, any shift") == {
        "days",
        "evenings",
        "overnights",
        "weekends",
    }


def _candidate(**kw) -> Candidate:
    base = dict(
        name="Test Person",
        email="test@example.org",
        phone="+15405550101",
        city="Roanoke",
        state="VA",
        application_date="2026-12-09",
        screener={"Which shifts can you work?": "Days, evenings, weekends"},
    )
    base.update(kw)
    return Candidate(**base)


def test_scoring_reasons_and_call_now():
    config = load_config()
    candidate = _candidate(
        screener={
            "Which shifts can you work?": "Days, evenings, weekends",
            "Experience": "Direct support professional, developmental disabilities, 6 years",
            "CPR": "CPR and First Aid, expires 2027-06",
            "Transportation": "Yes, reliable transportation and valid driver's license",
            "Start": "Immediately, 40 hours per week",
        }
    )
    score_candidate(candidate, config)
    assign_queue(candidate, config)
    assert candidate.score >= 90
    assert candidate.queue == "Call now"
    assert any("Roanoke-area" in r for r in candidate.reasons)
    assert any("CPR + first aid" in r for r in candidate.reasons)


def test_required_failure_goes_to_not_eligible_for_human():
    config = load_config()
    candidate = _candidate(
        screener={"Are you 18 or older?": "No", "Which shifts can you work?": "Days"}
    )
    score_candidate(candidate, config)
    assign_queue(candidate, config)
    assert candidate.queue == "Not eligible"
    assert "Human confirms" in candidate.next_action


def test_missing_phone_goes_to_missing_info():
    config = load_config()
    candidate = _candidate(phone="")
    score_candidate(candidate, config)
    assign_queue(candidate, config)
    assert candidate.queue == "Missing info"
    assert "phone" in candidate.next_action


def test_config_override_weights_and_localities(tmp_path):
    config_path = tmp_path / "config.json"
    config_path.write_text(
        json.dumps({"localities": ["richmond"], "thresholds": {"call_now": 10}}),
        encoding="utf-8",
    )
    config = load_config(config_path)
    assert config["localities"] == ["richmond"]
    assert config["thresholds"]["call_now"] == 10
    assert config["weights"]["location"] == 20  # defaults preserved


def test_end_to_end_sample(tmp_path):
    result = run_pipeline(
        SAMPLE / "candidates.csv", SAMPLE / "resumes", tmp_path / "out", log=lambda *a: None
    )
    assert result["input_rows"] == 30
    assert result["duplicates_removed"] == 2
    assert result["unique"] == 28
    assert result["counts"] == {
        "Call now": 8,
        "Review": 10,
        "Missing info": 5,
        "Not eligible": 5,
    }
    assert result["unmatched"] == 1
    workbook = load_workbook(result["paths"]["workbook"])
    assert workbook.sheetnames == [
        "Summary",
        "Call now",
        "Review",
        "Missing info",
        "Not eligible",
        "All candidates",
        "Onboarding checklist",
        "Unmatched resumes",
    ]
    assert workbook["Call now"].max_row == 9  # header + 8
    assert workbook["Onboarding checklist"].max_row == 1 + 8 * 8
    with result["paths"]["csv"].open(newline="", encoding="utf-8") as handle:
        rows = list(csv.DictReader(handle))
    assert len(rows) == 28
    scores = [int(r["Score"]) for r in rows]
    assert scores == sorted(scores, reverse=True)
