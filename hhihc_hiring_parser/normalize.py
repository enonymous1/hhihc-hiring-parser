"""Normalization helpers for names, phones, emails, and dates."""

from __future__ import annotations

import re
from datetime import date, datetime

_DATE_FORMATS = (
    "%Y-%m-%d",
    "%m/%d/%Y",
    "%m-%d-%Y",
    "%Y/%m/%d",
    "%b %d, %Y",
    "%B %d, %Y",
    "%d %b %Y",
    "%Y-%m-%dT%H:%M:%S",
    "%m/%d/%y",
)


def normalize_name(value: str | None) -> str:
    if not value:
        return ""
    name = " ".join(str(value).strip().split())
    # "Doe, Jane" -> "Jane Doe"
    if "," in name:
        last, _, first = name.partition(",")
        if first.strip() and last.strip():
            name = f"{first.strip()} {last.strip()}"
    return name.title() if name.isupper() or name.islower() else name


def normalize_email(value: str | None) -> str:
    if not value:
        return ""
    return str(value).strip().lower()


def phone_digits(value: str | None) -> str:
    if not value:
        return ""
    digits = re.sub("[^0-9]", "", str(value))
    if len(digits) == 11 and digits.startswith("1"):
        digits = digits[1:]
    return digits


def normalize_phone(value: str | None) -> str:
    """Return +1XXXXXXXXXX for a 10-digit US number, else '' if unusable."""
    digits = phone_digits(value)
    if len(digits) == 10:
        return f"+1{digits}"
    return ""


def parse_date(value: str | None) -> date | None:
    if not value:
        return None
    text = str(value).strip()
    if not text:
        return None
    for fmt in _DATE_FORMATS:
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    # ISO datetime with timezone etc: take the date part.
    match = re.search("([0-9]{4})-([0-9]{2})-([0-9]{2})", text)
    if match:
        try:
            return date(int(match.group(1)), int(match.group(2)), int(match.group(3)))
        except ValueError:
            return None
    return None


def split_location(value: str | None) -> tuple[str, str]:
    """'Roanoke, VA' -> ('Roanoke', 'VA'); 'Roanoke' -> ('Roanoke', '')."""
    if not value:
        return "", ""
    parts = [p.strip() for p in str(value).split(",") if p.strip()]
    if not parts:
        return "", ""
    if len(parts) >= 2 and len(parts[-1]) <= 3:
        return ", ".join(parts[:-1]).title(), parts[-1].upper()
    return parts[0].title(), ""
