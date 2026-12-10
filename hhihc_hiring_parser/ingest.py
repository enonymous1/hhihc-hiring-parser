"""CSV ingest with tolerant column-alias mapping, plus dedupe."""

from __future__ import annotations

import csv
import re
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from pathlib import Path

from .normalize import (
    normalize_email,
    normalize_name,
    normalize_phone,
    parse_date,
    phone_digits,
    split_location,
)

# Canonical field -> accepted header aliases (compared after squashing
# case/punctuation). Indeed exports vary by account and over time.
ALIASES: dict[str, tuple[str, ...]] = {
    "name": ("candidate name", "name", "full name", "applicant name", "candidate"),
    "first_name": ("first name", "firstname", "given name"),
    "last_name": ("last name", "lastname", "surname", "family name"),
    "email": ("email", "email address", "candidate email", "e mail"),
    "phone": ("phone", "phone number", "candidate phone", "mobile", "telephone", "cell"),
    "job_title": ("job title", "job", "position", "role", "applied for", "job applied for"),
    "location": ("location", "candidate location", "city state", "address"),
    "city": ("city", "town"),
    "state": ("state", "state province"),
    "application_date": (
        "application date",
        "applied date",
        "date applied",
        "applied",
        "application submitted",
        "rsvp date",
        "date",
    ),
    "status": ("status", "candidate status", "stage", "disposition"),
    "resume_file": ("resume file", "resume filename", "resume", "cv file", "attachment"),
    "resume_text": ("resume text", "cv text", "resume content"),
}


def _squash(header: str) -> str:
    return " ".join(re.sub("[^a-z0-9]+", " ", header.lower()).split())


def map_columns(headers: list[str]) -> dict[str, str]:
    """Map canonical field -> actual CSV header. Unmapped headers are
    treated as screener question/answer columns by the caller."""
    squashed = {_squash(h): h for h in headers}
    mapping: dict[str, str] = {}
    for field_name, aliases in ALIASES.items():
        for alias in aliases:
            if alias in squashed and squashed[alias] not in mapping.values():
                mapping[field_name] = squashed[alias]
                break
    return mapping


@dataclass
class Candidate:
    name: str = ""
    email: str = ""
    phone: str = ""
    job_title: str = ""
    city: str = ""
    state: str = ""
    location_raw: str = ""
    application_date: str = ""  # ISO date or ""
    status: str = ""
    resume_file: str = ""
    resume_text: str = ""
    screener: dict[str, str] = field(default_factory=dict)
    duplicates: list[str] = field(default_factory=list)
    matched_resume: str = ""
    score: int = 0
    reasons: list[str] = field(default_factory=list)
    queue: str = ""
    next_action: str = ""
    flags: list[str] = field(default_factory=list)

    @property
    def combined_text(self) -> str:
        parts = [
            self.city,
            self.state,
            self.location_raw,
            " ".join(f"{q} {a}" for q, a in self.screener.items()),
            self.resume_text,
        ]
        return "\n".join(p for p in parts if p)


def read_candidates_csv(path: str | Path) -> tuple[list[Candidate], dict[str, str], list[str]]:
    """Return (candidates, column mapping, screener headers)."""
    path = Path(path)
    if not path.exists():
        raise FileNotFoundError(f"Input CSV not found: {path}")
    # utf-8-sig tolerates the BOM Excel/Indeed sometimes add.
    with path.open(newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        if not reader.fieldnames:
            raise ValueError(f"Input CSV has no header row: {path}")
        headers = [h for h in reader.fieldnames if h]
        mapping = map_columns(headers)
        mapped_headers = set(mapping.values())
        screener_headers = [h for h in headers if h not in mapped_headers]
        candidates: list[Candidate] = []
        for row in reader:
            if not row or not any((v or "").strip() for v in row.values() if v):
                continue

            def get(field_name: str, row=row) -> str:
                header = mapping.get(field_name)
                return (row.get(header) or "").strip() if header else ""

            name = normalize_name(get("name"))
            if not name:
                name = normalize_name(f"{get('first_name')} {get('last_name')}")
            city, state = get("city").title(), get("state").upper()
            location_raw = get("location")
            if not city and location_raw:
                city, state = split_location(location_raw)
            parsed = parse_date(get("application_date"))
            candidate = Candidate(
                name=name,
                email=normalize_email(get("email")),
                phone=normalize_phone(get("phone")),
                job_title=get("job_title"),
                city=city,
                state=state,
                location_raw=location_raw,
                application_date=parsed.isoformat() if parsed else "",
                status=get("status"),
                resume_file=get("resume_file"),
                resume_text=get("resume_text"),
                screener={
                    h: (row.get(h) or "").strip()
                    for h in screener_headers
                    if (row.get(h) or "").strip()
                },
            )
            # Keep the raw phone visible if it could not be normalized.
            if not candidate.phone and get("phone"):
                candidate.flags.append(f"Unusable phone in export: {get('phone')}")
            candidates.append(candidate)
    return candidates, mapping, screener_headers


def _same_person(a: Candidate, b: Candidate) -> bool:
    if a.email and b.email and a.email == b.email:
        return True
    if a.phone and b.phone and phone_digits(a.phone) == phone_digits(b.phone):
        return True
    if a.name and b.name:
        ratio = SequenceMatcher(None, a.name.lower(), b.name.lower()).ratio()
        if ratio >= 0.92 and (a.city.lower() == b.city.lower() or not a.city or not b.city):
            # Name alone is not enough unless contact details are absent
            # on one side (avoids merging two different Jane Does).
            if not (a.email and b.email) and not (a.phone and b.phone):
                return True
    return False


def dedupe(candidates: list[Candidate]) -> tuple[list[Candidate], int]:
    """Keep the newest application per person; record duplicate history."""
    kept: list[Candidate] = []
    removed = 0
    # Newest first so the survivor is the most recent application.
    ordered = sorted(candidates, key=lambda c: c.application_date or "", reverse=True)
    for candidate in ordered:
        match = next((k for k in kept if _same_person(k, candidate)), None)
        if match is None:
            kept.append(candidate)
        else:
            removed += 1
            when = candidate.application_date or "unknown date"
            match.duplicates.append(
                f"Earlier application {when} for {candidate.job_title or 'unknown role'}"
                + (f" (status: {candidate.status})" if candidate.status else "")
            )
            # Fill blanks on the survivor from the older row.
            for attr in ("email", "phone", "city", "state", "resume_file", "resume_text"):
                if not getattr(match, attr) and getattr(candidate, attr):
                    setattr(match, attr, getattr(candidate, attr))
            for question, answer in candidate.screener.items():
                match.screener.setdefault(question, answer)
    return kept, removed
