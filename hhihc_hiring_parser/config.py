"""Configuration: Roanoke defaults, overridable via a JSON file."""

from __future__ import annotations

import copy
import json
from pathlib import Path

DEFAULT_CONFIG = {
    "target_hires": 20,
    "localities": [
        "roanoke",
        "salem",
        "vinton",
        "cave spring",
        "hollins",
        "botetourt",
        "daleville",
        "troutville",
        "buchanan",
        "fincastle",
        "christiansburg",
        "blacksburg",
        "bedford",
        "rocky mount",
    ],
    "needed_shifts": ["days", "evenings", "weekends"],
    "weights": {
        "location": 20,
        "shifts": 25,
        "experience": 25,
        "cpr": 10,
        "transportation": 10,
        "start_hours": 10,
    },
    "thresholds": {"call_now": 70, "review": 40},
    "required_rules": {
        "require_adult": True,
        "require_authorized": True,
        "require_in_area": True,
        "require_shift_match": True,
        "require_transportation": False,
        "require_background_willing": True,
    },
}


def _merge(base: dict, override: dict) -> dict:
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(base.get(key), dict):
            _merge(base[key], value)
        else:
            base[key] = value
    return base


def load_config(path: str | Path | None = None) -> dict:
    """Return defaults merged with an optional JSON config file."""
    config = copy.deepcopy(DEFAULT_CONFIG)
    if path is None:
        return config
    path = Path(path)
    if not path.exists():
        raise FileNotFoundError(f"Config file not found: {path}")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise ValueError(f"Config file is not valid JSON: {path} ({exc})") from exc
    if not isinstance(data, dict):
        raise ValueError(f"Config file must contain a JSON object: {path}")
    return _merge(config, data)
