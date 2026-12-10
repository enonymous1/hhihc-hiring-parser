// Hiring Board UI shell. All candidate data stays in this browser:
// parsing, scoring, saving (opt-in IndexedDB) and export are local.
// Candidate-controlled strings are only ever inserted with
// textContent — never innerHTML — so a crafted CSV cannot inject
// markup into the page.

import {
  WORKFLOW_STATUSES,
  candidatesToCsv,
  carryWorkflow,
  deserializeBoard,
  matchTextResumes,
  mergeBoards,
  processCsvText,
  processCsvTexts,
  queueCounts,
  serializeBoard,
} from "./core/board.js";
import { cloneConfig } from "./core/config.js";
import { formatPhone } from "./core/normalize.js";
import { QUEUES, rescoreAll } from "./core/scoring.js";
import { SAMPLE_CSV, SAMPLE_NAME } from "./sample-data.js";

const MAX_CSV_BYTES = 10 * 1024 * 1024;
const MAX_RESUME_BYTES = 2 * 1024 * 1024;
const DB_NAME = "hhihc-hiring-board";
const DB_STORE = "board";
const DB_KEY = "current";

const QUEUE_COLORS = {
  "Call now": "var(--call-now)",
  Review: "var(--review)",
  "Missing info": "var(--missing)",
  "Not eligible": "var(--not-eligible)",
};

const state = {
  board: null, // { candidates, source, unmatched_resumes }
  config: cloneConfig(),
  queue: "All",
  search: "",
  statusFilter: "All",
  sort: "score",
  sortDir: -1, // -1 descending, 1 ascending (per-column defaults below)
  selected: new Set(),
  persist: false,
  pendingResumes: [],
};

const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function setStatus(message, isError = false) {
  const line = $("statusLine");
  line.textContent = message;
  line.classList.toggle("error", isError);
}

/* ---------------- IndexedDB (opt-in persistence) ---------------- */

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(DB_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbGet() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(DB_STORE).objectStore(DB_STORE).get(DB_KEY);
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
  });
}

async function idbPut(value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readwrite");
    tx.objectStore(DB_STORE).put(value, DB_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDelete() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readwrite");
    tx.objectStore(DB_STORE).delete(DB_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

let saveTimer = null;
function scheduleSave() {
  if (!state.persist || !state.board) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await idbPut(serializeBoard(state.board, state.config));
    } catch (err) {
      setStatus(`Could not save on this device: ${err.message}`, true);
    }
  }, 300);
}

/* ---------------- Theme menu ---------------- */

const THEME_ICONS = {
  light:
    "M12 17a5 5 0 1 1 0-10 5 5 0 0 1 0 10Zm0-15 1 3h-2l1-3Zm0 20-1-3h2l-1 3ZM2 12l3-1v2l-3-1Zm20 0-3 1v-2l3 1ZM4.2 4.2l2.8 1.4-1.4 1.4L4.2 4.2Zm15.6 15.6-2.8-1.4 1.4-1.4 1.4 2.8Zm0-15.6-1.4 2.8-1.4-1.4 2.8-1.4ZM4.2 19.8l1.4-2.8L7 18.4l-2.8 1.4Z",
  dark: "M20.4 14.2A8.5 8.5 0 1 1 9.8 3.6a7 7 0 1 0 10.6 10.6Z",
  auto: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 2v16a8 8 0 0 1 0-16Z",
};

function renderThemeMenu() {
  const mode = window.__hiringBoardTheme.getMode();
  const icon = $("themeIcon");
  icon.replaceChildren();
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", THEME_ICONS[mode]);
  path.setAttribute("fill", "currentColor");
  icon.append(path);
  $("themeBtn").setAttribute("aria-label", `Theme: ${mode}. Change theme`);

  const menu = $("themeMenu");
  menu.replaceChildren();
  for (const option of ["light", "dark", "auto"]) {
    const button = el("button");
    button.type = "button";
    button.setAttribute("role", "menuitemradio");
    button.setAttribute("aria-checked", String(option === mode));
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("aria-hidden", "true");
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", THEME_ICONS[option]);
    p.setAttribute("fill", "currentColor");
    svg.append(p);
    button.append(svg, el("span", null, option[0].toUpperCase() + option.slice(1)));
    if (option === mode) button.append(el("span", "check-mark", "✓"));
    button.addEventListener("click", () => {
      window.__hiringBoardTheme.setMode(option);
      menu.hidden = true;
      $("themeBtn").setAttribute("aria-expanded", "false");
      renderThemeMenu();
    });
    menu.append(button);
  }
}

$("themeBtn").addEventListener("click", () => {
  const menu = $("themeMenu");
  menu.hidden = !menu.hidden;
  $("themeBtn").setAttribute("aria-expanded", String(!menu.hidden));
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".theme-menu-wrap")) {
    $("themeMenu").hidden = true;
    $("themeBtn").setAttribute("aria-expanded", "false");
  }
});

/* ---------------- Import ---------------- */

async function readFileText(file, maxBytes, label) {
  if (file.size > maxBytes) {
    throw new Error(
      `${label} is ${(file.size / 1024 / 1024).toFixed(1)} MB — the limit here is ${maxBytes / 1024 / 1024} MB.`,
    );
  }
  return file.text();
}

function applyResumesToBoard() {
  if (!state.board || state.pendingResumes.length === 0) return [];
  const unmatched = matchTextResumes(state.board.candidates, state.pendingResumes);
  state.board.unmatched_resumes = unmatched;
  rescoreAll(state.board.candidates, state.config);
  state.board.candidates.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return unmatched;
}

function setBoard(board, message) {
  const previous = state.board?.candidates ?? [];
  const carried = previous.length ? carryWorkflow(board.candidates, previous) : 0;
  state.board = board;
  state.selected.clear();
  const unmatched = applyResumesToBoard();
  renderAll();
  scheduleSave();
  const counts = queueCounts(board.candidates);
  let text =
    message ??
    `Loaded ${board.candidates.length} unique candidates ` +
      `(${board.source.input_rows ?? "?"} rows, ${board.source.duplicates_removed ?? 0} duplicates removed): ` +
      QUEUES.map((q) => `${q} ${counts[q]}`).join(", ") +
      ".";
  if (carried) text += ` Kept status/notes for ${carried} candidate(s) from the previous board.`;
  if (unmatched.length) text += ` Unmatched resumes: ${unmatched.join(", ")}.`;
  setStatus(text);
}

function importMode() {
  return document.querySelector('input[name="importMode"]:checked')?.value || "merge";
}

async function importCsvFiles(fileList) {
  const files = [...fileList].filter((f) => /\.csv$/i.test(f.name) || f.type.includes("csv"));
  if (!files.length) {
    setStatus("No CSV files in that selection.", true);
    return;
  }
  try {
    const inputs = [];
    for (const file of files) {
      inputs.push({ name: file.name, text: await readFileText(file, MAX_CSV_BYTES, file.name) });
    }
    const { board, report } = processCsvTexts(inputs, state.config);
    const parts = [];
    if (report.export_files) {
      parts.push(
        `${report.export_files} export file(s), ${report.input_rows} rows, ` +
          `${report.unique} unique candidates after dedupe`,
      );
    }
    if (report.call_sheets) {
      parts.push(
        report.rebuilt_from_call_sheet
          ? "rebuilt from call sheet only — screener answers are missing, " +
              "so scores are indicative until the original exports are re-imported"
          : `restored status/notes for ${report.workflow_restored} candidate(s) from the call sheet`,
      );
    }
    if (report.call_sheet_unmatched.length) {
      parts.push(`call-sheet rows with no match: ${report.call_sheet_unmatched.join(", ")}`);
    }

    if (state.board && importMode() === "merge") {
      const merged = mergeBoards(state.board, board, state.config);
      state.board = merged.board;
      state.selected.clear();
      const unmatched = applyResumesToBoard();
      renderAll();
      scheduleSave();
      let text =
        `Merged: ${parts.join("; ")}. ` +
        `${merged.report.added} new candidate(s) added, ` +
        `${merged.report.duplicates_merged} duplicate(s) merged, ` +
        `${merged.report.total} on the board.`;
      if (unmatched.length) text += ` Unmatched resumes: ${unmatched.join(", ")}.`;
      setStatus(text);
    } else {
      setBoard(board, `Loaded: ${parts.join("; ")}.`);
    }
  } catch (err) {
    setStatus(`Could not read those CSVs: ${err.message}`, true);
  }
}

const dropZone = $("dropZone");
dropZone.addEventListener("click", () => $("csvInput").click());
dropZone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    $("csvInput").click();
  }
});
for (const eventName of ["dragenter", "dragover"]) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.add("dragging");
  });
}
for (const eventName of ["dragleave", "drop"]) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.remove("dragging");
  });
}
dropZone.addEventListener("drop", (event) => {
  if (event.dataTransfer.files.length) importCsvFiles(event.dataTransfer.files);
});
$("csvInput").addEventListener("change", (event) => {
  if (event.target.files.length) importCsvFiles(event.target.files);
  event.target.value = "";
});

$("sampleBtn").addEventListener("click", () => {
  if (
    state.board &&
    !state.board.source.file_name?.includes("fictional") &&
    !window.confirm(
      "Replace the current board with the fictional sample? Export a JSON backup first if you need it.",
    )
  ) {
    return;
  }
  try {
    setBoard(
      processCsvText(SAMPLE_CSV, state.config, SAMPLE_NAME),
      "Fictional sample loaded — invented names, example.org emails, 555 phone numbers. " +
        "Try the queues, statuses, and exports; then drop in a real Indeed export.",
    );
  } catch (err) {
    setStatus(`Sample failed to load: ${err.message}`, true);
  }
});

$("resumeInput").addEventListener("change", async (event) => {
  const files = [...event.target.files];
  event.target.value = "";
  if (!files.length) return;
  try {
    const resumes = [];
    for (const file of files) {
      resumes.push({ name: file.name, text: await readFileText(file, MAX_RESUME_BYTES, file.name) });
    }
    state.pendingResumes = resumes;
    if (state.board) {
      const unmatched = applyResumesToBoard();
      renderAll();
      scheduleSave();
      setStatus(
        `Matched ${resumes.length - unmatched.length} of ${resumes.length} resume(s)` +
          (unmatched.length ? `; unmatched: ${unmatched.join(", ")}.` : "."),
      );
    } else {
      setStatus(`${resumes.length} resume(s) ready — they will be matched when you load a CSV.`);
    }
  } catch (err) {
    setStatus(`Could not read resumes: ${err.message}`, true);
  }
});

$("backupInput").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try {
    const text = await readFileText(file, MAX_CSV_BYTES, "That backup");
    const { board, config } = deserializeBoard(JSON.parse(text));
    state.config = config;
    syncSettingsControls();
    setBoard(board, `Backup restored: ${board.candidates.length} candidates.`);
  } catch (err) {
    setStatus(`Could not restore that backup: ${err.message}`, true);
  }
});

/* ---------------- Rendering ---------------- */

// Sensible first-click direction per sort key: best score and newest
// applications first, everything else in its natural order (queue
// priority, workflow order, soonest next action).
const SORT_DEFAULT_DIR = { score: -1, name: 1, queue: 1, status: 1, date: -1, next: 1 };

function compareCandidates(a, b) {
  const byName = a.name.localeCompare(b.name);
  const tie = b.score - a.score || byName;
  let primary = 0;
  if (state.sort === "name") primary = byName;
  else if (state.sort === "queue") primary = QUEUES.indexOf(a.queue) - QUEUES.indexOf(b.queue);
  else if (state.sort === "status") {
    primary =
      WORKFLOW_STATUSES.indexOf(a.workflow_status) -
      WORKFLOW_STATUSES.indexOf(b.workflow_status);
  } else if (state.sort === "date" || state.sort === "next") {
    const field = state.sort === "date" ? "application_date" : "next_action_date";
    // Missing dates always sort last, whichever direction is active.
    if (!a[field] && !b[field]) return tie;
    if (!a[field]) return 1;
    if (!b[field]) return -1;
    primary = a[field].localeCompare(b[field]);
  } else {
    primary = a.score - b.score;
  }
  return primary * state.sortDir || tie;
}

function setSort(key, toggle = false) {
  if (toggle && state.sort === key) {
    state.sortDir *= -1;
  } else {
    state.sort = key;
    state.sortDir = SORT_DEFAULT_DIR[key] ?? 1;
  }
  $("sortSelect").value = state.sort;
  renderRows();
}

function renderSortHeaders() {
  for (const th of document.querySelectorAll("th[data-sort-col]")) {
    const active = th.dataset.sortCol === state.sort;
    if (active) th.setAttribute("aria-sort", state.sortDir === 1 ? "ascending" : "descending");
    else th.removeAttribute("aria-sort");
    const arrow = th.querySelector(".sort-arrow");
    if (arrow) arrow.textContent = active ? (state.sortDir === 1 ? "\u25b2" : "\u25bc") : "";
    th.classList.toggle("sort-active", active);
  }
}

function visibleCandidates() {
  if (!state.board) return [];
  const needle = state.search.trim().toLowerCase();
  const rows = state.board.candidates.filter((c) => {
    if (state.queue !== "All" && c.queue !== state.queue) return false;
    if (state.statusFilter !== "All" && c.workflow_status !== state.statusFilter) return false;
    if (!needle) return true;
    const haystack = [
      c.name, c.city, c.state, c.email, c.phone, c.job_title, c.queue,
      c.workflow_status, ...Object.values(c.screener),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
  rows.sort(compareCandidates);
  return rows;
}

// Friendly labels for the canonical fields in the column mapping.
const FIELD_LABELS = {
  name: "Name",
  first_name: "First name",
  last_name: "Last name",
  email: "Email",
  phone: "Phone",
  job_title: "Job title",
  location: "Location",
  city: "City",
  state: "State",
  application_date: "Applied",
  status: "Imported status",
  resume_file: "Resume file",
  resume_text: "Resume text",
};

function appendMapping(container, mapping, screenerHeaders) {
  container.append(el("h3", "mapping-heading", "Recognized columns"));
  const grid = el("div", "mapping-grid");
  for (const [field, header] of Object.entries(mapping)) {
    const box = el("div", "mapping-box");
    box.append(
      el("span", "mapping-field", FIELD_LABELS[field] || field),
      el("span", "mapping-arrow", "\u2190"),
      el("span", "mapping-header", header),
    );
    grid.append(box);
  }
  container.append(grid);

  // The two fields the board cannot work well without.
  const missing = [];
  if (!mapping.name && !(mapping.first_name && mapping.last_name)) {
    missing.push("candidate name");
  }
  if (!mapping.phone) missing.push("phone number");
  if (missing.length) {
    container.append(
      el(
        "p",
        "mapping-warning",
        `No column was recognized for: ${missing.join(", ")}. ` +
          "Candidates may land in Missing info \u2014 check the export's headers.",
      ),
    );
  }

  if (screenerHeaders?.length) {
    container.append(
      el("h3", "mapping-heading", `Screener questions (${screenerHeaders.length})`),
    );
    const list = el("ol", "screener-list");
    for (const header of screenerHeaders) {
      list.append(el("li", null, header));
    }
    container.append(list);
  }
}

function renderSourceInfo() {
  const info = $("sourceInfo");
  info.replaceChildren();
  if (!state.board) {
    info.hidden = true;
    return;
  }
  info.hidden = false;
  const { source } = state.board;
  const files = source.files?.length
    ? source.files
    : source.file_name
      ? [
          {
            file_name: source.file_name,
            input_rows: source.input_rows,
            mapping: source.mapping || {},
            screener_headers: source.screener_headers || [],
          },
        ]
      : [];
  info.append(
    el(
      "p",
      null,
      `Source: ${source.file_name || "restored board"} \u2014 ${source.input_rows ?? "?"} rows in, ` +
        `${source.duplicates_removed ?? 0} duplicates removed, ${state.board.candidates.length} unique.`,
    ),
  );
  if (files.length > 1) {
    const list = el("ul", "source-files");
    for (const file of files) {
      list.append(el("li", null, `${file.file_name} \u2014 ${file.input_rows ?? "?"} rows`));
    }
    info.append(list);
  }
  const mappable = files.filter((f) => f.mapping && Object.keys(f.mapping).length);
  if (mappable.length) {
    const details = el("details", "mapping-details");
    details.append(el("summary", null, "Column mapping & screener questions"));
    details.append(
      el(
        "p",
        "muted small",
        "These CSV columns were recognized automatically. Every other column " +
          "is treated as a screener question and shown on each candidate.",
      ),
    );
    for (const file of mappable) {
      if (mappable.length > 1) {
        details.append(el("h3", "mapping-file", file.file_name));
      }
      appendMapping(details, file.mapping, file.screener_headers);
    }
    info.append(details);
  }
  if (state.board.unmatched_resumes?.length) {
    info.append(
      el("p", "muted", `Unmatched resumes (not guessed): ${state.board.unmatched_resumes.join(", ")}`),
    );
  }
}

function renderTabs() {
  const tabs = $("queueTabs");
  tabs.replaceChildren();
  if (!state.board) return;
  const counts = queueCounts(state.board.candidates);
  for (const queue of ["All", ...QUEUES]) {
    const button = el("button", "queue-tab");
    button.type = "button";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(state.queue === queue));
    if (QUEUE_COLORS[queue]) {
      const dot = el("span", "dot");
      dot.style.background = QUEUE_COLORS[queue];
      button.append(dot);
    }
    button.append(
      el("span", null, queue),
      el("span", "count", String(queue === "All" ? state.board.candidates.length : counts[queue])),
    );
    button.addEventListener("click", () => {
      state.queue = queue;
      renderTabs();
      renderRows();
    });
    tabs.append(button);
  }
}

function statusSelect(candidate) {
  const select = el("select");
  select.setAttribute("aria-label", `Status for ${candidate.name || "candidate"}`);
  for (const status of WORKFLOW_STATUSES) {
    const option = el("option", null, status);
    option.value = status;
    option.selected = candidate.workflow_status === status;
    select.append(option);
  }
  select.addEventListener("change", () => {
    candidate.workflow_status = select.value;
    renderSummary();
    scheduleSave();
  });
  return select;
}

function renderRows() {
  renderSortHeaders();
  const tbody = $("candidateRows");
  tbody.replaceChildren();
  const rows = visibleCandidates();
  $("emptyState").hidden = rows.length > 0;
  for (const candidate of rows) {
    const tr = el("tr");

    const checkCell = el("td");
    const checkbox = el("input");
    checkbox.type = "checkbox";
    checkbox.checked = state.selected.has(candidate.id);
    checkbox.setAttribute("aria-label", `Select ${candidate.name || "candidate"}`);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) state.selected.add(candidate.id);
      else state.selected.delete(candidate.id);
      renderSelectedCount();
    });
    checkCell.append(checkbox);
    tr.append(checkCell);

    const scoreCell = el("td");
    scoreCell.append(el("span", "score-badge", String(candidate.score)));
    tr.append(scoreCell);

    const nameCell = el("td");
    const nameButton = el("button", "candidate-name", candidate.name || "(no name)");
    nameButton.type = "button";
    nameButton.addEventListener("click", () => openCandidate(candidate));
    nameCell.append(nameButton);
    const place = [candidate.city, candidate.state].filter(Boolean).join(", ");
    const sub = [place, candidate.job_title, candidate.application_date]
      .filter(Boolean)
      .join(" · ");
    if (sub) nameCell.append(el("div", "cell-sub", sub));
    tr.append(nameCell);

    const contactCell = el("td");
    if (candidate.phone) {
      const link = el("a", null, formatPhone(candidate.phone));
      link.href = `tel:${candidate.phone}`;
      contactCell.append(link);
    }
    if (candidate.email) {
      const link = el("a", null, candidate.email);
      link.href = `mailto:${candidate.email}`;
      contactCell.append(el("div", "cell-sub"), link);
    }
    if (!candidate.phone && !candidate.email) contactCell.append(el("span", "cell-sub", "—"));
    tr.append(contactCell);

    const queueCell = el("td");
    const pill = el("span", "queue-pill", candidate.queue);
    pill.style.color = QUEUE_COLORS[candidate.queue] || "inherit";
    queueCell.append(pill);
    tr.append(queueCell);

    const statusCell = el("td");
    statusCell.append(statusSelect(candidate));
    tr.append(statusCell);

    const nextCell = el("td");
    nextCell.append(el("div", null, candidate.next_action));
    if (candidate.next_action_date) {
      nextCell.append(el("div", "cell-sub", `by ${candidate.next_action_date}`));
    }
    if (candidate.notes) nextCell.append(el("div", "cell-sub", candidate.notes));
    tr.append(nextCell);

    tbody.append(tr);
  }
  $("selectAll").checked = rows.length > 0 && rows.every((c) => state.selected.has(c.id));
  renderSelectedCount();
}

function renderSelectedCount() {
  $("selectedCount").textContent = state.selected.size
    ? `${state.selected.size} selected`
    : "";
}

function renderSummary() {
  if (!state.board) return;
  const hired = state.board.candidates.filter((c) => c.workflow_status === "Hired").length;
  const target = state.config.target_hires;
  $("boardSummary").textContent =
    `${state.board.candidates.length} unique candidates · ${hired} hired` +
    (target ? ` of ${target} target` : "");
}

function renderAll() {
  $("boardSection").hidden = !state.board;
  const hasBoard = Boolean(state.board);
  $("exportCsvBtn").disabled = !hasBoard;
  $("exportQueueBtn").disabled = !hasBoard;
  $("exportJsonBtn").disabled = !hasBoard;
  renderSourceInfo();
  renderTabs();
  renderSummary();
  renderRows();
}

/* ---------------- Candidate dialog ---------------- */

function dialogSection(title) {
  const section = el("section", "dialog-section");
  section.append(el("h3", null, title));
  return section;
}

function openCandidate(candidate) {
  const dialog = $("candidateDialog");
  $("dialogName").textContent = candidate.name || "(no name)";
  $("dialogMeta").textContent = [
    `Score ${candidate.score}`,
    candidate.queue,
    [candidate.city, candidate.state].filter(Boolean).join(", "),
    candidate.job_title,
    candidate.application_date ? `applied ${candidate.application_date}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const body = $("dialogBody");
  body.replaceChildren();

  const contact = dialogSection("Contact");
  const contactLine = el("p");
  if (candidate.phone) {
    const link = el("a", null, formatPhone(candidate.phone));
    link.href = `tel:${candidate.phone}`;
    contactLine.append(link, document.createTextNode("  "));
  }
  if (candidate.email) {
    const link = el("a", null, candidate.email);
    link.href = `mailto:${candidate.email}`;
    contactLine.append(link);
  }
  if (!candidate.phone && !candidate.email) contactLine.textContent = "No phone or email in the export.";
  contact.append(contactLine);
  if (candidate.status) contact.append(el("p", "muted", `Imported status: ${candidate.status}`));
  if (candidate.matched_resume) {
    contact.append(el("p", "muted", `Matched resume: ${candidate.matched_resume}`));
  }
  if (candidate.sources?.length) {
    contact.append(el("p", "muted", `Seen in: ${candidate.sources.join(", ")}`));
  }
  body.append(contact);

  const why = dialogSection("Why this score");
  const reasons = el("ul");
  for (const reason of candidate.reasons) reasons.append(el("li", null, reason));
  why.append(reasons, el("p", "muted", `Next action: ${candidate.next_action}`));
  body.append(why);

  if (Object.keys(candidate.screener).length) {
    const screener = dialogSection("Screener answers");
    const dl = el("dl", "qa");
    for (const [question, answer] of Object.entries(candidate.screener)) {
      dl.append(el("dt", null, question), el("dd", null, answer));
    }
    screener.append(dl);
    body.append(screener);
  }

  if (candidate.duplicates.length) {
    const dupes = dialogSection("Duplicate applications merged");
    const list = el("ul");
    for (const dupe of candidate.duplicates) list.append(el("li", null, dupe));
    dupes.append(list);
    body.append(dupes);
  }

  if (candidate.resume_text) {
    const resume = dialogSection("Resume text");
    resume.append(el("div", "resume-text", candidate.resume_text.slice(0, 8000)));
    body.append(resume);
  }

  const workflow = dialogSection("Your workflow");
  const grid = el("div", "workflow-grid");
  const statusLabel = el("label", "control");
  statusLabel.append(el("span", null, "Status"), statusSelect(candidate));
  const dateLabel = el("label", "control");
  const dateInput = el("input");
  dateInput.type = "date";
  dateInput.value = candidate.next_action_date || "";
  dateInput.addEventListener("change", () => {
    candidate.next_action_date = dateInput.value;
    renderRows();
    scheduleSave();
  });
  dateLabel.append(el("span", null, "Next action date"), dateInput);
  const notesLabel = el("label", "control");
  const notes = el("textarea");
  notes.value = candidate.notes || "";
  notes.placeholder = "Call notes, interview time, documents still needed…";
  notes.addEventListener("input", () => {
    candidate.notes = notes.value;
    scheduleSave();
  });
  notes.addEventListener("change", renderRows);
  notesLabel.append(el("span", null, "Notes"), notes);
  grid.append(statusLabel, dateLabel, notesLabel);
  workflow.append(grid);
  body.append(workflow);

  dialog.showModal();
}

$("dialogClose").addEventListener("click", () => $("candidateDialog").close());
$("candidateDialog").addEventListener("click", (event) => {
  if (event.target === $("candidateDialog")) $("candidateDialog").close();
});

/* ---------------- Controls ---------------- */

$("searchInput").addEventListener("input", (event) => {
  state.search = event.target.value;
  renderRows();
});
$("statusFilter").addEventListener("change", (event) => {
  state.statusFilter = event.target.value;
  renderRows();
});
$("sortSelect").addEventListener("change", (event) => {
  setSort(event.target.value);
});
for (const btn of document.querySelectorAll(".sort-btn")) {
  btn.addEventListener("click", () => setSort(btn.dataset.sort, true));
}
$("selectAll").addEventListener("change", (event) => {
  for (const candidate of visibleCandidates()) {
    if (event.target.checked) state.selected.add(candidate.id);
    else state.selected.delete(candidate.id);
  }
  renderRows();
});
$("bulkApply").addEventListener("click", () => {
  if (!state.board || state.selected.size === 0) {
    setStatus("Select at least one candidate first.", true);
    return;
  }
  const status = $("bulkStatus").value;
  let changed = 0;
  for (const candidate of state.board.candidates) {
    if (state.selected.has(candidate.id)) {
      candidate.workflow_status = status;
      changed += 1;
    }
  }
  renderRows();
  renderSummary();
  scheduleSave();
  setStatus(`Set ${changed} candidate(s) to “${status}”.`);
});

function fillStatusSelects() {
  const filter = $("statusFilter");
  filter.replaceChildren();
  for (const status of ["All", ...WORKFLOW_STATUSES]) {
    const option = el("option", null, status === "All" ? "All statuses" : status);
    option.value = status;
    filter.append(option);
  }
  const bulk = $("bulkStatus");
  bulk.replaceChildren();
  for (const status of WORKFLOW_STATUSES) {
    const option = el("option", null, status);
    option.value = status;
    bulk.append(option);
  }
}

/* ---------------- Settings ---------------- */

const ALL_SHIFTS = ["days", "evenings", "overnights", "weekends"];

function syncSettingsControls() {
  const wrap = $("shiftChecks");
  wrap.replaceChildren();
  for (const shift of ALL_SHIFTS) {
    const label = el("label", "check");
    const checkbox = el("input");
    checkbox.type = "checkbox";
    checkbox.checked = state.config.needed_shifts.includes(shift);
    checkbox.addEventListener("change", () => {
      state.config.needed_shifts = ALL_SHIFTS.filter((s) =>
        s === shift ? checkbox.checked : state.config.needed_shifts.includes(s),
      );
      rescoreAndRender(`Shifts needed: ${state.config.needed_shifts.join(", ") || "none"}.`);
    });
    label.append(checkbox, document.createTextNode(shift));
    wrap.append(label);
  }
  $("thresholdInput").value = state.config.thresholds.call_now;
  $("targetInput").value = state.config.target_hires;
}

function rescoreAndRender(message) {
  if (state.board) {
    rescoreAll(state.board.candidates, state.config);
    state.board.candidates.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    renderAll();
    scheduleSave();
  }
  if (message) setStatus(message);
}

$("thresholdInput").addEventListener("change", (event) => {
  const value = Math.max(0, Math.min(100, Number(event.target.value) || 0));
  state.config.thresholds.call_now = value;
  event.target.value = value;
  rescoreAndRender(`“Call now” threshold set to ${value}.`);
});
$("targetInput").addEventListener("change", (event) => {
  const value = Math.max(0, Math.min(500, Number(event.target.value) || 0));
  state.config.target_hires = value;
  event.target.value = value;
  renderSummary();
  scheduleSave();
});

/* ---------------- Save / export / clear ---------------- */

$("persistToggle").addEventListener("change", async (event) => {
  state.persist = event.target.checked;
  try {
    if (state.persist) {
      if (state.board) await idbPut(serializeBoard(state.board, state.config));
      setStatus("Board will be remembered on this device (this browser only).");
    } else {
      await idbDelete();
      setStatus("Saved board deleted from this device. The current board stays until you close the tab.");
    }
  } catch (err) {
    state.persist = false;
    event.target.checked = false;
    setStatus(`Browser storage is unavailable here: ${err.message}`, true);
  }
});

function download(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = el("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function stamp() {
  return new Date().toISOString().slice(0, 10);
}

$("exportCsvBtn").addEventListener("click", () => {
  if (!state.board) return;
  download(
    `hiring-call-sheet-${stamp()}.csv`,
    candidatesToCsv(state.board.candidates),
    "text/csv;charset=utf-8",
  );
  setStatus("Ranked CSV exported for all candidates. Keep it private — it contains contact details.");
});
$("exportQueueBtn").addEventListener("click", () => {
  if (!state.board) return;
  const rows = visibleCandidates();
  const slug = state.queue.toLowerCase().replace(/[^a-z]+/g, "-");
  download(`hiring-${slug}-${stamp()}.csv`, candidatesToCsv(rows), "text/csv;charset=utf-8");
  setStatus(`Exported ${rows.length} candidate(s) from the current view.`);
});
$("exportJsonBtn").addEventListener("click", () => {
  if (!state.board) return;
  download(
    `hiring-board-backup-${stamp()}.json`,
    JSON.stringify(serializeBoard(state.board, state.config), null, 2),
    "application/json",
  );
  setStatus("JSON backup exported. It contains candidate contact details — store it somewhere private.");
});
$("clearBtn").addEventListener("click", async () => {
  if (
    state.board &&
    !window.confirm("Clear the board and any copy saved on this device? Export first if you need it.")
  ) {
    return;
  }
  state.board = null;
  state.selected.clear();
  state.pendingResumes = [];
  state.persist = false;
  $("persistToggle").checked = false;
  try {
    await idbDelete();
  } catch {
    /* nothing saved, or storage unavailable */
  }
  renderAll();
  setStatus("All candidate data cleared from this page and this device.");
});

/* ---------------- Init ---------------- */

async function init() {
  renderThemeMenu();
  fillStatusSelects();
  syncSettingsControls();
  renderAll();
  try {
    const saved = await idbGet();
    if (saved) {
      const { board, config } = deserializeBoard(saved);
      state.config = config;
      state.persist = true;
      $("persistToggle").checked = true;
      syncSettingsControls();
      state.board = board;
      renderAll();
      setStatus(
        `Restored the board saved on this device (${board.candidates.length} candidates). ` +
          "Use “Clear all data” when you are done with it.",
      );
    }
  } catch {
    /* no saved board, or storage unavailable: start empty */
  }
}

init();
