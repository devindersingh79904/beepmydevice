# Disabled workflows

These are staged, not active. GitHub only runs workflows in
`.github/workflows/`, so nothing here executes. They are off by the owner's
choice, not because they fail: every command in the three test workflows
passes locally.

- **`backend-tests.yml`**: migrations, black, pylint, mypy and pytest against
  PostgreSQL 17.
- **`frontend-tests.yml`**: typecheck, lint and Jest with coverage thresholds.
- **`web-tests.yml`**: typecheck, lint, Vitest and the build.
- **`deploy.yml`**: manual trigger only. It builds both images, then fails at
  the first step still marked TODO (registry, backup, migrations, target).

## Enabling

Only when the owner asks. Move one file at a time:

```bash
mkdir -p .github/workflows
git mv .github/workflows.disabled/web-tests.yml .github/workflows/
```

Leave `deploy.yml` off until its TODO steps are written for the real host.
