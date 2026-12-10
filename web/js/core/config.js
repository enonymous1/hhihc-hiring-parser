// Default config. Shape and values mirror the Python DEFAULT_CONFIG in
// hhihc_hiring_parser/config.py (and config.example.json); a Python test
// asserts they stay identical so the CLI and the web board score the same.
// Keep this object literal in plain JSON syntax for that parity check.
export const DEFAULT_CONFIG = {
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
    "rocky mount"
  ],
  "needed_shifts": ["days", "evenings", "weekends"],
  "weights": {
    "location": 20,
    "shifts": 25,
    "experience": 25,
    "cpr": 10,
    "transportation": 10,
    "start_hours": 10
  },
  "thresholds": { "call_now": 70, "review": 40 },
  "required_rules": {
    "require_adult": true,
    "require_authorized": true,
    "require_in_area": true,
    "require_shift_match": true,
    "require_transportation": false,
    "require_background_willing": true
  }
};

export function cloneConfig(config = DEFAULT_CONFIG) {
  return JSON.parse(JSON.stringify(config));
}

// Merge a user/imported config over the defaults, same semantics as the
// Python _merge: nested objects merge, everything else replaces.
export function mergeConfig(override) {
  const base = cloneConfig();
  if (!override || typeof override !== "object" || Array.isArray(override)) return base;
  const merge = (target, source) => {
    for (const [key, value] of Object.entries(source)) {
      if (
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        target[key] &&
        typeof target[key] === "object" &&
        !Array.isArray(target[key])
      ) {
        merge(target[key], value);
      } else {
        target[key] = value;
      }
    }
    return target;
  };
  return merge(base, override);
}
