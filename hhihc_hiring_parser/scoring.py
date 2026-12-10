"""Transparent scoring with per-point reasons, and queue assignment.

Score sorts the call list; humans make every hiring/rejection decision.
No protected characteristics, no black-box model, no auto-rejections.
"""

from __future__ import annotations

import re
from datetime import date

from .ingest import Candidate

SHIFT_PATTERNS = {
    "days": ("day shift", "days", "daytime", "morning", "1st shift", "first shift"),
    "evenings": ("evening", "afternoon", "2nd shift", "second shift", "nights and weekends"),
    "overnights": ("overnight", "night shift", "3rd shift", "third shift", "graveyard"),
    "weekends": ("weekend", "saturday", "sunday"),
}

EXPERIENCE_KEYWORDS = (
    (
        ("direct support", "developmental disabilit", "dd waiver", "intellectual disabilit"),
        10,
        "DD/direct-support experience",
    ),
    (
        ("in-home", "in home", "home care", "home health", "personal care aide"),
        6,
        "in-home care experience",
    ),
    (("cna", "certified nursing assistant", "pca", "patient care"), 6, "CNA/PCA experience"),
    (
        ("behavioral health", "behavior technician", "rbt", "mental health"),
        5,
        "behavioral-health experience",
    ),
    (
        ("group home", "sponsored residential", "day program", "community engagement"),
        5,
        "residential/day-program experience",
    ),
    (("caregiver", "caregiving", "elder care", "senior care"), 4, "caregiving experience"),
)

_NO = {"no", "false", "n", "not willing", "unable", "cannot", "can't"}
_YES = {"yes", "true", "y", "willing", "able"}


def _answer_is_no(candidate: Candidate, *question_keywords: str) -> bool:
    for question, answer in candidate.screener.items():
        q = question.lower()
        if any(keyword in q for keyword in question_keywords):
            value = answer.strip().lower()
            if value in _NO or value.startswith("no ") or value.startswith("no,"):
                return True
    return False


def _answer_is_yes(candidate: Candidate, *question_keywords: str) -> bool:
    for question, answer in candidate.screener.items():
        q = question.lower()
        if any(keyword in q for keyword in question_keywords):
            value = answer.strip().lower()
            if value in _YES or value.startswith("yes"):
                return True
    return False


def detect_shifts(text: str) -> set[str]:
    lowered = text.lower()
    found = set()
    for shift, patterns in SHIFT_PATTERNS.items():
        if any(pattern in lowered for pattern in patterns):
            found.add(shift)
    # "any shift / flexible / open availability" counts as all shifts.
    if any(p in lowered for p in ("any shift", "flexible", "open availability", "all shifts")):
        found.update(SHIFT_PATTERNS)
    return found


def _experience_years(text: str) -> float:
    years = 0.0
    for match in re.finditer("([0-9]+(?:[.][0-9]+)?)[ ]*\\+?[ ]*(?:years|yrs)", text.lower()):
        try:
            years = max(years, float(match.group(1)))
        except ValueError:
            continue
    return min(years, 40.0)


def _cpr_expiry(text: str) -> str:
    match = re.search(
        "(?:cpr|first aid)[^0-9]{0,40}(?:exp[a-z]*|through|until|valid to)[^0-9]{0,10}([0-9]{4}-[0-9]{2}|[0-9]{1,2}/[0-9]{4})",
        text.lower(),
    )
    return match.group(1) if match else ""


def score_candidate(candidate: Candidate, config: dict) -> Candidate:
    weights = config["weights"]
    text = candidate.combined_text
    lowered = text.lower()
    reasons: list[str] = []
    score = 0

    # Location
    localities = [str(loc).lower() for loc in config["localities"]]
    city = candidate.city.lower()
    in_area = bool(city and any(city == loc or loc in city for loc in localities)) or any(
        loc in lowered for loc in localities
    )
    if in_area:
        score += weights["location"]
        reasons.append(
            f"+{weights['location']} Roanoke-area locality ({candidate.city or 'in text'})"
        )
    elif candidate.state.upper() == "VA":
        points = weights["location"] // 2
        score += points
        reasons.append(f"+{points} in Virginia but outside listed localities ({candidate.city})")
    elif city or candidate.state:
        reasons.append(f"+0 outside service area ({candidate.city}, {candidate.state})".strip())
    else:
        reasons.append("+0 location unknown")

    # Shifts
    needed = [str(s).lower() for s in config["needed_shifts"]]
    shifts = detect_shifts(text)
    matched = [s for s in needed if s in shifts]
    if matched:
        points = round(weights["shifts"] * len(matched) / max(len(needed), 1))
        score += points
        reasons.append(f"+{points} shift match: {', '.join(matched)}")
    elif shifts:
        reasons.append(f"+0 shifts offered ({', '.join(sorted(shifts))}) do not match openings")
    else:
        reasons.append("+0 shift availability unknown")

    # Experience
    exp_points = 0
    exp_reasons = []
    if "no experience" not in lowered and "no relevant experience" not in lowered:
        for keywords, points, label in EXPERIENCE_KEYWORDS:
            if any(keyword in lowered for keyword in keywords):
                exp_points += points
                exp_reasons.append(label)
    exp_points = min(exp_points, 15)
    years = _experience_years(text)
    if years:
        exp_points += round(min(years, 5) / 5 * 10)
        exp_reasons.append(f"{years:g} years stated")
    exp_points = min(exp_points, weights["experience"])
    score += exp_points
    reasons.append(
        f"+{exp_points} experience"
        + (f" ({'; '.join(exp_reasons)})" if exp_reasons else " (none found)")
    )

    # CPR / first aid
    has_cpr = "cpr" in lowered
    has_first_aid = "first aid" in lowered
    expiry = _cpr_expiry(text)
    expired = False
    if expiry:
        year = int(expiry.split("-")[0]) if "-" in expiry else int(expiry.split("/")[1])
        expired = year < date.today().year
    if (has_cpr or has_first_aid) and not expired:
        points = weights["cpr"] if (has_cpr and has_first_aid) else round(weights["cpr"] * 0.7)
        score += points
        label = (
            "CPR + first aid"
            if (has_cpr and has_first_aid)
            else ("CPR" if has_cpr else "first aid")
        )
        reasons.append(f"+{points} {label}" + (f" (expires {expiry})" if expiry else ""))
    elif expired:
        reasons.append(f"+0 CPR/first aid appears expired ({expiry})")
    else:
        reasons.append("+0 no CPR/first aid found")

    # Transportation
    has_transport = any(
        p in lowered
        for p in (
            "reliable transportation",
            "own transportation",
            "own vehicle",
            "my car",
            "transportation: yes",
        )
    ) or _answer_is_yes(candidate, "transportation")
    has_license = any(
        p in lowered
        for p in ("driver's license", "drivers license", "valid license", "licensed driver")
    )
    if has_transport and has_license:
        score += weights["transportation"]
        reasons.append(f"+{weights['transportation']} transportation + driver's license")
    elif has_transport or has_license:
        points = round(weights["transportation"] * 0.6)
        score += points
        reasons.append(
            f"+{points} {'transportation' if has_transport else 'driver license'} mentioned"
        )
    else:
        reasons.append("+0 transportation unknown")

    # Start date / hours
    start_points = 0
    start_reasons = []
    if any(p in lowered for p in ("immediately", "as soon as possible", "asap", "right away")):
        start_points += 5
        start_reasons.append("can start immediately")
    elif re.search("start[^0-9]{0,20}[0-9]{4}-[0-9]{2}-[0-9]{2}", lowered) or _answer_is_yes(
        candidate, "start"
    ):
        start_points += 3
        start_reasons.append("start date stated")
    hours_match = re.search("([0-9]{2})[ ]*(?:hours|hrs)[ ]*(?:per|a|/)[ ]*(?:week|wk)", lowered)
    if hours_match:
        hours = int(hours_match.group(1))
        if hours >= 30:
            start_points += 5
            start_reasons.append(f"wants {hours} hrs/week")
        else:
            start_points += 3
            start_reasons.append(f"wants {hours} hrs/week")
    start_points = min(start_points, weights["start_hours"])
    score += start_points
    reasons.append(
        f"+{start_points} start/hours"
        + (f" ({'; '.join(start_reasons)})" if start_reasons else " (unknown)")
    )

    candidate.score = max(0, min(100, score))
    candidate.reasons = reasons
    candidate.flags = [f for f in candidate.flags if not f.startswith("shifts:")]
    candidate.flags.append("shifts:" + (",".join(sorted(shifts)) if shifts else "unknown"))
    candidate.flags.append("in_area:" + ("yes" if in_area else "no"))
    return candidate


def required_failures(candidate: Candidate, config: dict) -> list[str]:
    rules = config["required_rules"]
    failures = []
    if rules.get("require_adult") and _answer_is_no(candidate, "18", "adult", "age"):
        failures.append("Screener: not 18 or older")
    if rules.get("require_authorized") and _answer_is_no(
        candidate, "authorized", "work in the us", "work in the united states", "eligible to work"
    ):
        failures.append("Screener: not authorized to work in the US")
    if rules.get("require_background_willing") and _answer_is_no(
        candidate, "background check", "fingerprint", "registry"
    ):
        failures.append("Screener: not willing to complete background check")
    shifts_flag = next((f for f in candidate.flags if f.startswith("shifts:")), "shifts:unknown")
    shifts = set(shifts_flag.split(":", 1)[1].split(",")) - {"unknown", ""}
    needed = {str(s).lower() for s in config["needed_shifts"]}
    if rules.get("require_shift_match") and shifts and not (shifts & needed):
        failures.append(f"Shifts offered ({', '.join(sorted(shifts))}) do not match openings")
    in_area = "in_area:yes" in candidate.flags
    if rules.get("require_in_area") and not in_area and (candidate.city or candidate.state):
        failures.append(f"Outside listed localities ({candidate.city}, {candidate.state})")
    if rules.get("require_transportation") and _answer_is_no(candidate, "transportation"):
        failures.append("Screener: no reliable transportation")
    return failures


def assign_queue(candidate: Candidate, config: dict) -> Candidate:
    failures = required_failures(candidate, config)
    shifts_unknown = "shifts:unknown" in candidate.flags
    if failures:
        candidate.queue = "Not eligible"
        candidate.next_action = "Human confirms before any rejection: " + "; ".join(failures)
        candidate.reasons.extend(f"REQUIRED: {f}" for f in failures)
    elif not candidate.phone or shifts_unknown or not candidate.name:
        missing = []
        if not candidate.name:
            missing.append("name")
        if not candidate.phone:
            missing.append("phone")
        if shifts_unknown:
            missing.append("shift availability")
        candidate.queue = "Missing info"
        candidate.next_action = "Ask for: " + ", ".join(missing)
    elif candidate.score >= config["thresholds"]["call_now"]:
        candidate.queue = "Call now"
        candidate.next_action = "Call/text to book interview"
    else:
        candidate.queue = "Review"
        candidate.next_action = "Review application; call if openings remain"
    return candidate
