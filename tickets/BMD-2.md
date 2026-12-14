# BMD-2: Send APNs device token on iOS instead of FCM token (M2b)
- **Jira:** https://devindersingh79904.atlassian.net/browse/BMD-2
- **Status:** `To Do`
- **Scope:** `frontend/src/services/` (push registration), `frontend/__tests__/`
- **AC:** iOS sends APNs token (`getAPNSToken`) to `POST /devices/register`; Android sends FCM token; Jest/tsc/eslint pass.
