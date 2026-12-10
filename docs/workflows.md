# GitHub Actions workflows

| Workflow | File | Trigger | What it does |
|---|---|---|---|
| CI | `.github/workflows/ci.yml` | Push to `main`, pull requests | Ruff lint + format check, pytest on Python 3.11/3.12, fictional-sample smoke run |

No Pages/deploy workflow: this is a local-only tool that handles
applicant PII, so nothing is published.

## Actions used

| Action | Vendor | Link | Typical usage |
|---|---|---|---|
| `actions/checkout@v7` | GitHub | https://github.com/actions/checkout | Check out the repository onto the runner |
| `actions/setup-python@v7` | GitHub | https://github.com/actions/setup-python | Install the matrix Python version and put it on PATH |

Pins copied from the known-good hhihc-staff workflows.
