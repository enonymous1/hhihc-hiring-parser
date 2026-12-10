// Transparent scoring with per-point reasons, and queue assignment.
// Ported from hhihc_hiring_parser/scoring.py — keep the two in step;
// the shared fictional sample is the parity fixture (28 unique,
// Call now 8 / Review 10 / Missing info 5 / Not eligible 5).
// Score sorts the call list; humans make every hiring/rejection
// decision. No protected characteristics, no black-box model, no
// auto-rejections.

import { combinedText } from "./ingest.js";

export const QUEUES = ["Call now", "Review", "Missing info", "Not eligible"];

const SHIFT_PATTERNS = {
  days: ["day shift", "days", "daytime", "morning", "1st shift", "first shift"],
  evenings: ["evening", "afternoon", "2nd shift", "second shift", "nights and weekends"],
  overnights: ["overnight", "night shift", "3rd shift", "third shift", "graveyard"],
  weekends: ["weekend", "saturday", "sunday"],
};

const EXPERIENCE_KEYWORDS = [
  [["direct support", "developmental disabilit", "dd waiver", "intellectual disabilit"], 10, "DD/direct-support experience"],
  [["in-home", "in home", "home care", "home health", "personal care aide"], 6, "in-home care experience"],
  [["cna", "certified nursing assistant", "pca", "patient care"], 6, "CNA/PCA experience"],
  [["behavioral health", "behavior technician", "rbt", "mental health"], 5, "behavioral-health experience"],
  [["group home", "sponsored residential", "day program", "community engagement"], 5, "residential/day-program experience"],
  [["caregiver", "caregiving", "elder care", "senior care"], 4, "caregiving experience"],
];

const NO = new Set(["no", "false", "n", "not willing", "unable", "cannot", "can't"]);
const YES = new Set(["yes", "true", "y", "willing", "able"]);

function answerIsNo(candidate, keywords) {
  for (const [question, answer] of Object.entries(candidate.screener)) {
    const q = question.toLowerCase();
    if (keywords.some((k) => q.includes(k))) {
      const value = answer.trim().toLowerCase();
      if (NO.has(value) || value.startsWith("no ") || value.startsWith("no,")) return true;
    }
  }
  return false;
}

function answerIsYes(candidate, keywords) {
  for (const [question, answer] of Object.entries(candidate.screener)) {
    const q = question.toLowerCase();
    if (keywords.some((k) => q.includes(k))) {
      const value = answer.trim().toLowerCase();
      if (YES.has(value) || value.startsWith("yes")) return true;
    }
  }
  return false;
}

export function detectShifts(text) {
  const lowered = text.toLowerCase();
  const found = new Set();
  for (const [shift, patterns] of Object.entries(SHIFT_PATTERNS)) {
    if (patterns.some((p) => lowered.includes(p))) found.add(shift);
  }
  if (["any shift", "flexible", "open availability", "all shifts"].some((p) => lowered.includes(p))) {
    for (const shift of Object.keys(SHIFT_PATTERNS)) found.add(shift);
  }
  return found;
}

function experienceYears(text) {
  let years = 0;
  const pattern = new RegExp("([0-9]+(?:[.][0-9]+)?)[ ]*[+]?[ ]*(?:years|yrs)", "g");
  for (const match of text.toLowerCase().matchAll(pattern)) {
    years = Math.max(years, parseFloat(match[1]) || 0);
  }
  return Math.min(years, 40);
}

function cprExpiry(text) {
  const pattern = new RegExp(
    "(?:cpr|first aid)[^0-9]{0,40}(?:exp[a-z]*|through|until|valid to)[^0-9]{0,10}([0-9]{4}-[0-9]{2}|[0-9]{1,2}/[0-9]{4})",
  );
  const match = text.toLowerCase().match(pattern);
  return match ? match[1] : "";
}

export function scoreCandidate(candidate, config) {
  const weights = config.weights;
  const text = combinedText(candidate);
  const lowered = text.toLowerCase();
  const reasons = [];
  let score = 0;

  // Location
  const localities = config.localities.map((loc) => String(loc).toLowerCase());
  const city = candidate.city.toLowerCase();
  const inArea =
    Boolean(city && localities.some((loc) => city === loc || city.includes(loc))) ||
    localities.some((loc) => lowered.includes(loc));
  if (inArea) {
    score += weights.location;
    reasons.push(`+${weights.location} Roanoke-area locality (${candidate.city || "in text"})`);
  } else if (candidate.state.toUpperCase() === "VA") {
    const points = Math.floor(weights.location / 2);
    score += points;
    reasons.push(`+${points} in Virginia but outside listed localities (${candidate.city})`);
  } else if (city || candidate.state) {
    reasons.push(`+0 outside service area (${candidate.city}, ${candidate.state})`.trim());
  } else {
    reasons.push("+0 location unknown");
  }

  // Shifts
  const needed = config.needed_shifts.map((s) => String(s).toLowerCase());
  const shifts = detectShifts(text);
  const matched = needed.filter((s) => shifts.has(s));
  if (matched.length > 0) {
    const points = Math.round((weights.shifts * matched.length) / Math.max(needed.length, 1));
    score += points;
    reasons.push(`+${points} shift match: ${matched.join(", ")}`);
  } else if (shifts.size > 0) {
    reasons.push(`+0 shifts offered (${[...shifts].sort().join(", ")}) do not match openings`);
  } else {
    reasons.push("+0 shift availability unknown");
  }

  // Experience
  let expPoints = 0;
  const expReasons = [];
  if (!lowered.includes("no experience") && !lowered.includes("no relevant experience")) {
    for (const [keywords, points, label] of EXPERIENCE_KEYWORDS) {
      if (keywords.some((k) => lowered.includes(k))) {
        expPoints += points;
        expReasons.push(label);
      }
    }
  }
  expPoints = Math.min(expPoints, 15);
  const years = experienceYears(text);
  if (years) {
    expPoints += Math.round((Math.min(years, 5) / 5) * 10);
    expReasons.push(`${years} years stated`);
  }
  expPoints = Math.min(expPoints, weights.experience);
  score += expPoints;
  reasons.push(
    `+${expPoints} experience` + (expReasons.length ? ` (${expReasons.join("; ")})` : " (none found)"),
  );

  // CPR / first aid
  const hasCpr = lowered.includes("cpr");
  const hasFirstAid = lowered.includes("first aid");
  const expiry = cprExpiry(text);
  let expired = false;
  if (expiry) {
    const year = expiry.includes("-")
      ? parseInt(expiry.split("-")[0], 10)
      : parseInt(expiry.split("/")[1], 10);
    expired = year < new Date().getFullYear();
  }
  if ((hasCpr || hasFirstAid) && !expired) {
    const points =
      hasCpr && hasFirstAid ? weights.cpr : Math.round(weights.cpr * 0.7);
    score += points;
    const label = hasCpr && hasFirstAid ? "CPR + first aid" : hasCpr ? "CPR" : "first aid";
    reasons.push(`+${points} ${label}` + (expiry ? ` (expires ${expiry})` : ""));
  } else if (expired) {
    reasons.push(`+0 CPR/first aid appears expired (${expiry})`);
  } else {
    reasons.push("+0 no CPR/first aid found");
  }

  // Transportation
  const hasTransport =
    ["reliable transportation", "own transportation", "own vehicle", "my car", "transportation: yes"].some(
      (p) => lowered.includes(p),
    ) || answerIsYes(candidate, ["transportation"]);
  const hasLicense = ["driver's license", "drivers license", "valid license", "licensed driver"].some(
    (p) => lowered.includes(p),
  );
  if (hasTransport && hasLicense) {
    score += weights.transportation;
    reasons.push(`+${weights.transportation} transportation + driver's license`);
  } else if (hasTransport || hasLicense) {
    const points = Math.round(weights.transportation * 0.6);
    score += points;
    reasons.push(`+${points} ${hasTransport ? "transportation" : "driver license"} mentioned`);
  } else {
    reasons.push("+0 transportation unknown");
  }

  // Start date / hours
  let startPoints = 0;
  const startReasons = [];
  if (["immediately", "as soon as possible", "asap", "right away"].some((p) => lowered.includes(p))) {
    startPoints += 5;
    startReasons.push("can start immediately");
  } else if (
    new RegExp("start[^0-9]{0,20}[0-9]{4}-[0-9]{2}-[0-9]{2}").test(lowered) ||
    answerIsYes(candidate, ["start"])
  ) {
    startPoints += 3;
    startReasons.push("start date stated");
  }
  const hoursMatch = lowered.match(new RegExp("([0-9]{2})[ ]*(?:hours|hrs)[ ]*(?:per|a|/)[ ]*(?:week|wk)"));
  if (hoursMatch) {
    const hours = parseInt(hoursMatch[1], 10);
    startPoints += hours >= 30 ? 5 : 3;
    startReasons.push(`wants ${hours} hrs/week`);
  }
  startPoints = Math.min(startPoints, weights.start_hours);
  score += startPoints;
  reasons.push(
    `+${startPoints} start/hours` + (startReasons.length ? ` (${startReasons.join("; ")})` : " (unknown)"),
  );

  candidate.score = Math.max(0, Math.min(100, score));
  candidate.reasons = reasons;
  candidate.flags = candidate.flags.filter(
    (f) => !f.startsWith("shifts:") && !f.startsWith("in_area:"),
  );
  candidate.flags.push("shifts:" + (shifts.size ? [...shifts].sort().join(",") : "unknown"));
  candidate.flags.push("in_area:" + (inArea ? "yes" : "no"));
  return candidate;
}

export function requiredFailures(candidate, config) {
  const rules = config.required_rules;
  const failures = [];
  if (rules.require_adult && answerIsNo(candidate, ["18", "adult", "age"])) {
    failures.push("Screener: not 18 or older");
  }
  if (
    rules.require_authorized &&
    answerIsNo(candidate, ["authorized", "work in the us", "work in the united states", "eligible to work"])
  ) {
    failures.push("Screener: not authorized to work in the US");
  }
  if (
    rules.require_background_willing &&
    answerIsNo(candidate, ["background check", "fingerprint", "registry"])
  ) {
    failures.push("Screener: not willing to complete background check");
  }
  const shiftsFlag = candidate.flags.find((f) => f.startsWith("shifts:")) || "shifts:unknown";
  const shifts = new Set(
    shiftsFlag
      .split(":")[1]
      .split(",")
      .filter((s) => s && s !== "unknown"),
  );
  const needed = new Set(config.needed_shifts.map((s) => String(s).toLowerCase()));
  if (rules.require_shift_match && shifts.size > 0 && ![...shifts].some((s) => needed.has(s))) {
    failures.push(`Shifts offered (${[...shifts].sort().join(", ")}) do not match openings`);
  }
  const inArea = candidate.flags.includes("in_area:yes");
  if (rules.require_in_area && !inArea && (candidate.city || candidate.state)) {
    failures.push(`Outside listed localities (${candidate.city}, ${candidate.state})`);
  }
  if (rules.require_transportation && answerIsNo(candidate, ["transportation"])) {
    failures.push("Screener: no reliable transportation");
  }
  return failures;
}

export function assignQueue(candidate, config) {
  const failures = requiredFailures(candidate, config);
  const shiftsUnknown = candidate.flags.includes("shifts:unknown");
  // Drop REQUIRED reasons from a previous scoring pass before re-adding.
  candidate.reasons = candidate.reasons.filter((r) => !r.startsWith("REQUIRED:"));
  if (failures.length > 0) {
    candidate.queue = "Not eligible";
    candidate.next_action = "Human confirms before any rejection: " + failures.join("; ");
    candidate.reasons.push(...failures.map((f) => `REQUIRED: ${f}`));
  } else if (!candidate.phone || shiftsUnknown || !candidate.name) {
    const missing = [];
    if (!candidate.name) missing.push("name");
    if (!candidate.phone) missing.push("phone");
    if (shiftsUnknown) missing.push("shift availability");
    candidate.queue = "Missing info";
    candidate.next_action = "Ask for: " + missing.join(", ");
  } else if (candidate.score >= config.thresholds.call_now) {
    candidate.queue = "Call now";
    candidate.next_action = "Call/text to book interview";
  } else {
    candidate.queue = "Review";
    candidate.next_action = "Review application; call if openings remain";
  }
  return candidate;
}

export function rescoreAll(candidates, config) {
  for (const candidate of candidates) {
    scoreCandidate(candidate, config);
    assignQueue(candidate, config);
  }
  return candidates;
}
