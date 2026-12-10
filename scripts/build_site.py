"""Assemble the static hiring-board site for GitHub Pages.

Copies web/ into the output directory (default _site/) and adds
.nojekyll. Fails loudly if the built site references any external
resource: the board's privacy claim is that it makes no network
requests with candidate data, so an http(s) asset URL or a missing
CSP would break the product, not just the build.

    python scripts/build_site.py [--out _site]
"""

from __future__ import annotations

import argparse
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"

# The SVG XML namespace is an identifier, not a fetched resource.
ALLOWED = ("http://www.w3.org/2000/svg",)
EXTERNAL_RE = re.compile(r"https?://[^\s\"'<>)]+")


def build(out: Path) -> list[Path]:
    if not (WEB / "index.html").exists():
        raise FileNotFoundError(f"Web board not found: {WEB}")
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(WEB, out, ignore=shutil.ignore_patterns("package.json"))
    (out / ".nojekyll").write_text("", encoding="utf-8")

    files = sorted(p for p in out.rglob("*") if p.is_file())
    problems: list[str] = []
    for path in files:
        if path.suffix not in {".html", ".css", ".js"}:
            continue
        text = path.read_text(encoding="utf-8")
        for url in EXTERNAL_RE.findall(text):
            if not any(url.startswith(allowed) for allowed in ALLOWED):
                problems.append(f"{path.relative_to(out)}: external resource {url}")
    index = (out / "index.html").read_text(encoding="utf-8")
    if "connect-src 'none'" not in index:
        problems.append("index.html: CSP connect-src 'none' is missing")
    if "noindex" not in index:
        problems.append("index.html: robots noindex is missing")
    if problems:
        raise ValueError("Site build failed privacy checks:\n" + "\n".join(problems))
    return files


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default="_site", help="output directory (default _site)")
    args = parser.parse_args()
    out = Path(args.out)
    if not out.is_absolute():
        out = ROOT / out
    files = build(out)
    total = sum(p.stat().st_size for p in files)
    print(f"Built {out} ({len(files)} files, {total} bytes, no external resources)")


if __name__ == "__main__":
    main()
