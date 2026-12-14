# BMD-5: Back WebSocketManager and rate limiter with Redis pub/sub
- **Jira:** https://devindersingh79904.atlassian.net/browse/BMD-5
- **Status:** `To Do`
- **Scope:** `backend/src/services/websocket_manager.py`, `backend/src/middleware/rate_limit.py`, `backend/src/config.py`, `backend/docker/docker-compose.yml`, `backend/requirements.txt`, `backend/tests/`
- **AC:** Redis pub/sub & counters when `REDIS_URL` is set; clean in-memory fallback when empty; pytest/mypy/pylint/black pass.
