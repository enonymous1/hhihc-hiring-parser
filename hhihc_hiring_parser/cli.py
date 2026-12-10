"""Command-line interface. Local only; no network calls."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from . import __version__
from .pipeline import run_pipeline


def _sample_dir() -> Path:
    # Repo layout: <root>/sample next to the package; also allow running
    # from inside the repo root.
    candidates = [
        Path(__file__).resolve().parent.parent / "sample",
        Path.cwd() / "sample",
    ]
    for candidate in candidates:
        if (candidate / "candidates.csv").exists():
            return candidate
    return candidates[0]


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="hhihc-hiring-parser",
        description=(
            "Parse an Indeed candidate CSV export (+ resumes) into a ranked, "
            "deduped call sheet. Runs locally; applicant files never leave this PC."
        ),
    )
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    sub = parser.add_subparsers(dest="command")
    parse = sub.add_parser("parse", help="Parse candidates and write the call sheet")
    parse.add_argument("--input", help="Indeed candidate CSV export")
    parse.add_argument("--resumes", help="Folder of resume files (PDF/DOCX/TXT)")
    parse.add_argument("--config", help="JSON config file (see config.example.json)")
    parse.add_argument("--out", default="output", help="Output folder (default: output)")
    parse.add_argument(
        "--sample",
        action="store_true",
        help="Run the bundled fictional sample end to end",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command != "parse":
        parser.print_help()
        return 2
    input_csv = args.input
    resumes = args.resumes
    if args.sample:
        sample = _sample_dir()
        input_csv = input_csv or str(sample / "candidates.csv")
        resumes = resumes or str(sample / "resumes")
        print(f"Sample mode: fictional data from {sample}")
    if not input_csv:
        print("Error: --input is required (or use --sample).", file=sys.stderr)
        return 2
    try:
        result = run_pipeline(input_csv, resumes, args.out, args.config)
    except (FileNotFoundError, ValueError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    print(
        "Done: {unique} unique candidates ({dup} duplicates removed). "
        "Call now={call}, Review={review}, Missing info={missing}, "
        "Not eligible={notelig} (human confirms rejections).".format(
            unique=result["unique"],
            dup=result["duplicates_removed"],
            call=result["counts"]["Call now"],
            review=result["counts"]["Review"],
            missing=result["counts"]["Missing info"],
            notelig=result["counts"]["Not eligible"],
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
