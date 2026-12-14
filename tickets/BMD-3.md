# BMD-3: Add Alert All action on mobile dashboard (FEAT-015)
- **Jira:** https://devindersingh79904.atlassian.net/browse/BMD-3
- **Status:** `To Do`
- **Scope:** `frontend/src/screens/AppStack/DashboardScreen.tsx`, `frontend/src/hooks/`, `frontend/__tests__/`
- **AC:** Tapping "Alert All" calls `POST /alerts/send` with all alertable device IDs; disabled when none exist; Jest/tsc/eslint pass.
