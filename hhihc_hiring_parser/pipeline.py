"""End-to-end pipeline: CSV + resumes -> scored queues -> outputs."""

from __future__ import annotations

from collections import Counter
from pathlib import Path

from .config import load_config
from .ingest import dedupe, read_candidates_csv
from .output import QUEUES, write_outputs
from .resumes import load_resumes, match_resumes
from .scoring import assign_queue, score_candidate


def run_pipeline(
    input_csv: str | Path,
    resumes_dir: str | Path | None,
    out_dir: str | Path,
    config_path: str | Path | None = None,
    log=print,
) -> dict:
    config = load_config(config_path)
    log(f"Reading candidates: {input_csv}")
    candidates, mapping, screener_headers = read_candidates_csv(input_csv)
    log(f"  {len(candidates)} rows read")
    log("  Column mapping: " + (", ".join(f"{k} <- {v}" for k, v in mapping.items()) or "none"))
    log(f"  Screener columns ({len(screener_headers)}): {', '.join(screener_headers) or 'none'}")
    input_rows = len(candidates)

    candidates, removed = dedupe(candidates)
    log(f"Dedupe: {removed} duplicate(s) removed, {len(candidates)} unique candidates")

    resumes = load_resumes(resumes_dir)
    if resumes_dir:
        log(f"Resumes: {len(resumes)} file(s) loaded from {resumes_dir}")
    unmatched = match_resumes(candidates, resumes)
    log(f"  {len(resumes) - len(unmatched)} matched, {len(unmatched)} unmatched")

    for candidate in candidates:
        score_candidate(candidate, config)
        assign_queue(candidate, config)
    counts = Counter(c.queue for c in candidates)
    log("Queues: " + ", ".join(f"{q}={counts.get(q, 0)}" for q in QUEUES))

    paths = write_outputs(
        candidates,
        unmatched,
        out_dir,
        config=config,
        input_rows=input_rows,
        duplicates_removed=removed,
        resumes_loaded=len(resumes),
    )
    log(f"Wrote {paths['workbook']}")
    log(f"Wrote {paths['csv']}")
    return {
        "input_rows": input_rows,
        "duplicates_removed": removed,
        "unique": len(candidates),
        "resumes_loaded": len(resumes),
        "unmatched": len(unmatched),
        "counts": {q: counts.get(q, 0) for q in QUEUES},
        "paths": paths,
        "candidates": candidates,
    }
