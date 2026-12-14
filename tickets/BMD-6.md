# BMD-6: Add staged web CI workflow and proxy hardening (DEP-010, R-012)
- **Jira:** https://devindersingh79904.atlassian.net/browse/BMD-6
- **Status:** `To Do`
- **Scope:** `.github/workflows.disabled/web-tests.yml`, `backend/docker/docker-compose.yml`, `docs/DEPLOYMENT.md`
- **AC:** Staged `web-tests.yml` runs `web` test/typecheck/lint/build on Node 22; compose/docs enforce non-wildcard `CORS_ORIGINS` & `FORWARDED_ALLOW_IPS`; `.github/workflows/` stays off.
