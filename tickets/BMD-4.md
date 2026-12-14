# BMD-4: Add user profile update endpoint and web UI (FEAT-008)
- **Jira:** https://devindersingh79904.atlassian.net/browse/BMD-4
- **Status:** `To Do`
- **Scope:** `backend/src/models/user.py`, `backend/migrations/versions/`, `backend/src/routes/auth.py`, `backend/src/schemas/auth.py`, `backend/src/services/auth_service.py`, `backend/tests/`, `web/src/pages/SettingsPage.tsx`, `web/src/services/`, `web/src/types/`
- **AC:** `PATCH /auth/profile` persists `display_name`; web SettingsPage edits & displays it; backend + web tests/linters pass.
