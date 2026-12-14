# BeepMyDevice — Planning Log

## 2026-12-14 11:28 - Project Bootstrap & Plan Architect
- **Jira Project:** `BeepMyDevice` (Key: `BMD`)
- **Board Columns:** 7-stage (`Planning`, `To Do`, `In Dev`, `Strict Review`, `QA`, `Merged to Dev`, `Done`)
- **Goal:** Link existing BeepMyDevice repository to a dedicated Jira project (`BMD`), create token-efficient cross-linked docs (`docs/INDEX.md`, `docs/architecture.md`, `docs/spec.md`, `docs/plan.md`), and queue atomic starter tickets in `To Do`.
- **Tech Stack:** FastAPI + SQLAlchemy 2.0 + PostgreSQL 17 (`backend/`), React Native 0.88 + TypeScript (`frontend/`), React 18 + Vite + nginx (`web/`).
- **Decisions:**
  - Adopted `BMD` key with full 7-stage `pipeline-orchestrator` workflow (`Planning` -> `To Do` -> `In Dev` -> `Strict Review` -> `QA` -> `Merged to Dev` -> `Done`).
  - Kept existing detailed docs (`docs/API.md`, `docs/AUDIT.md`, `docs/FEATURES.md`, `docs/DEPLOYMENT.md`) intact as legacy reference, while adding compact `docs/INDEX.md` (< 80 lines), `docs/architecture.md`, `docs/spec.md`, and `docs/plan.md` for minimal-token agent context.
  - Derived 6 atomic starter tickets (`BMD-1`..`BMD-6`) from `PENDING.md` and `CLAUDE.md`.
- **Open Questions:**
  - `BMD-1` requires owner-supplied legal entity details in `web/legal/documents.json`.
  - `BMD-3` and `BMD-4` are queued for implementation; owner can confirm final UI copy/placement on review.
- **Created Tickets:**
  - `BMD-1` (`To Do`, `[1/4]` posted) — Finalize legal documents and sync to mobile
  - `BMD-2` (`To Do`, `[1/4]` posted) — Send APNs device token on iOS instead of FCM token
  - `BMD-3` (`To Do`, `[1/4]` posted) — Add Alert All action on mobile dashboard (`FEAT-015`)
  - `BMD-4` (`To Do`, `[1/4]` posted) — Add user profile update endpoint and web UI (`FEAT-008`)
  - `BMD-5` (`To Do`, `[1/4]` posted) — Back WebSocketManager and rate limiter with Redis pub/sub
  - `BMD-6` (`To Do`, `[1/4]` posted) — Add staged web CI workflow and proxy hardening (`DEP-010`, `R-012`)

## 2026-12-14 11:48 - Local Execution Loop (`BMD-2`..`BMD-6`)
- Implemented, tested, and strict-reviewed `BMD-2`, `BMD-3`, `BMD-4`, `BMD-5`, and `BMD-6` on isolated `feature/BMD-*` branches (`[Stage: QA] [2/4] Implementation Summary` posted to each in Jira; `artifacts/BMD-{2..6}/{review.md,report.html}` generated).
- `BMD-1` remains in `To Do` pending owner legal entity values for `web/legal/documents.json`.
## 2026-12-14 11:57 - E2 QA, Merge to `dev`, & Close (`BMD-2`..`BMD-6`)
- Merged `feature/BMD-2`..`feature/BMD-6` into `dev` branch; ran Playwright E2 QA on `BMD-4` (`QA-01` desktop `1280x800`, `QA-02` mobile `390x844` — both PASS).
- Posted `[3/4]` and `[4/4]` to `BMD-2`..`BMD-6` and transitioned them to `Done`. `BMD-1` remains in `Planning` for owner legal values.
