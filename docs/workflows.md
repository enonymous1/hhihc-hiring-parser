# GitHub Actions workflows

| Workflow | File | Trigger | What it does |
|---|---|---|---|
| CI | `.github/workflows/ci.yml` | Push to `main`, pull requests | Ruff lint + format check, pytest on Python 3.11/3.12, fictional-sample smoke run, Node web-core tests, site build check |
| Pages | `.github/workflows/pages.yml` | Push to `main` touching `web/` (or sample/build scripts), manual dispatch | Validate (Node tests + privacy build check) → build `_site/` and upload the Pages artifact → deploy, as separate jobs |

The Pages site publishes only static code and the fictional sample.
Candidate data is parsed in the visitor's browser and never uploaded
(CSP `connect-src 'none'`; `scripts/build_site.py` fails the build on
any external resource). One-time setup after the first push: repo
Settings → Pages → Build and deployment → Source: **GitHub Actions**.

Build and deploy are separate jobs on purpose: uploading the Pages
artifact and deploying it in the same job hits GitHub's "0 artifacts
found" visibility transient, and re-running a combined job can stack
duplicate `github-pages` artifacts on one run. If a deploy ever
reports 0 artifacts, re-run the failed deploy job only.

## Actions used

| Action | Vendor | Link | Typical usage |
|---|---|---|---|
| `actions/checkout@v7` | GitHub | https://github.com/actions/checkout | Check out the repository onto the runner |
| `actions/setup-python@v7` | GitHub | https://github.com/actions/setup-python | Install the matrix Python version and put it on PATH |
| `actions/configure-pages@v6` | GitHub | https://github.com/actions/configure-pages | Configure GitHub Pages for the deployment |
| `actions/upload-pages-artifact@v5` | GitHub | https://github.com/actions/upload-pages-artifact | Upload the built `_site/` as the `github-pages` artifact |
| `actions/deploy-pages@v5` | GitHub | https://github.com/actions/deploy-pages | Deploy the uploaded artifact to GitHub Pages |

Node is preinstalled on the `ubuntu-latest` runner, so the web-core
tests need no setup action. Action pins copied from the known-good
hhihc-staff / jpl-dev workflows.
