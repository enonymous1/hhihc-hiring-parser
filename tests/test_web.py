"""Web board guards: config parity, sample freshness, privacy build.

The JS behaviour itself is covered by tests_js/ (node --test); these
tests keep the two implementations from drifting apart and keep the
Pages build honest about its no-network claim.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

from build_site import build  # noqa: E402
from make_sample_js import render  # noqa: E402

from hhihc_hiring_parser.config import DEFAULT_CONFIG  # noqa: E402


def test_js_default_config_matches_python():
    text = (ROOT / "web" / "js" / "core" / "config.js").read_text(encoding="utf-8")
    match = re.search(r"export const DEFAULT_CONFIG = (\{.*?\n\});", text, re.DOTALL)
    assert match, "DEFAULT_CONFIG object literal not found in config.js"
    assert json.loads(match.group(1)) == DEFAULT_CONFIG


def test_embedded_sample_is_fresh():
    sample = (ROOT / "sample" / "candidates.csv").read_bytes().decode("utf-8")
    generated = (ROOT / "web" / "js" / "sample-data.js").read_text(encoding="utf-8")
    assert generated == render(sample), "run: python scripts/make_sample_js.py"


def test_site_build_is_self_contained(tmp_path):
    files = build(tmp_path / "_site")
    names = {str(p.relative_to(tmp_path / "_site")) for p in files}
    assert "index.html" in names
    assert ".nojekyll" in names
    assert "js/app.js" in names
    assert "js/core/board.js" in names
    assert "package.json" not in names
    index = (tmp_path / "_site" / "index.html").read_text(encoding="utf-8")
    assert "connect-src 'none'" in index
    assert "noindex" in index


def test_no_innerhtml_with_candidate_data():
    # Candidate strings must go through textContent only.
    app = (ROOT / "web" / "js" / "app.js").read_text(encoding="utf-8")
    assert ".innerHTML" not in app


def test_pages_workflow_splits_build_and_deploy():
    workflow = (ROOT / ".github" / "workflows" / "pages.yml").read_text(encoding="utf-8")
    assert "upload-pages-artifact" in workflow
    assert "deploy-pages" in workflow
    # Deploy is its own job that needs build (standing rule: never
    # upload + deploy in one job).
    deploy_section = workflow.split("\n  deploy:", 1)[1]
    assert "needs: build" in deploy_section
    assert "upload-pages-artifact" not in deploy_section
    build_section = workflow.split("\n  build:", 1)[1].split("\n  deploy:", 1)[0]
    assert "deploy-pages" not in build_section
