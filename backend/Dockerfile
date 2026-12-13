# syntax=docker/dockerfile:1

# Both stages use one base, pinned by digest so two builds of one commit are
# the same (DEP-007). Python 3.11 is supported until 2027-10. Bump the digest
# deliberately, in both FROM lines:
#   docker pull python:3.11-slim && docker image inspect python:3.11-slim --format '{{index .RepoDigests 0}}'

# --- Build stage -------------------------------------------------------------
FROM python:3.11-slim@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34 AS builder

WORKDIR /app

# Build tools are needed for psycopg2 and cryptography wheels, and are dropped
# from the runtime image below.
RUN apt-get update && apt-get install -y --no-install-recommends \
        build-essential libpq-dev \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir --prefix=/install -r requirements.txt

# --- Runtime stage -----------------------------------------------------------
FROM python:3.11-slim@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
        libpq5 curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --shell /bin/bash appuser

COPY --from=builder /install /usr/local
COPY src/ ./src/
COPY migrations/ ./migrations/
COPY alembic.ini ./

# Copied before dropping to appuser: the chmod needs root, and a non-executable
# entrypoint fails with "permission denied" at container start rather than at
# build time, which is a slow way to find a one-bit mistake.
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

# /app is root-owned after the COPYs above, and the process runs as appuser.
# Anything the app writes at runtime therefore fails with EACCES — which is how
# a configured LOG_FILE_PATH took the container down on its first start, with
# "Permission denied: 'logs'" repeating behind a healthcheck that never passed.
#
# Prefer stdout in a container (see docker-compose.yml); this makes a file path
# work when someone sets one anyway.
RUN mkdir -p /app/logs && chown -R appuser:appuser /app

# Never run the API as root.
USER appuser

# LOG_FILE_PATH empty: stdout only, which `docker logs` and platforms collect.
# That is also the code default (DEP-008); stated here so the image does not
# depend on it.
#
# FORWARDED_ALLOW_IPS (read by uvicorn itself): the proxies whose
# X-Forwarded-For names the real client (SEC-019). Per-address rate limits key
# on that client, so behind a proxy this must name the proxy -- an address or a
# CIDR, comma separated -- or every user shares the proxy's one counter and a
# single script locks everyone out. The default trusts only loopback, which is
# safe and right when nothing proxies. With two proxies in a row (a TLS edge in
# front of the dashboard's nginx) name BOTH, or every user keys on the edge
# (R-012). Never "*": uvicorn would then believe a hop the client wrote itself;
# the API refuses to boot with it in production. See docs/DEPLOYMENT.md.
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    LOG_FILE_PATH="" \
    FORWARDED_ALLOW_IPS="127.0.0.1"

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -fsS http://localhost:8000/health || exit 1

# --workers 1 is stated explicitly, not left to Uvicorn's default.
#
# Two structures live in process memory until Redis lands in Phase 2:
# WebSocketManager's connection registry, and the rate-limit counters. A second
# worker — or a second replica behind a load balancer — breaks both, and
# neither failure is loud:
#
#   Device status silently stops updating for whichever users landed on the
#   other process, and the dashboard shows stale state while looking live.
#
#   Each process counts attempts on its own, so every rate limit (login
#   guessing included) is multiplied by the number of processes.
#
# Sessions live in PostgreSQL (M2a), so signing out holds across processes.
# Scaling this image horizontally is still not safe. Run one instance.
#
# --proxy-headers: take the client from X-Forwarded-For when the peer is in
# FORWARDED_ALLOW_IPS (above). --no-server-header: responses do not announce
# "Server: uvicorn" (DEP-011).
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["uvicorn", "src.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--proxy-headers", "--no-server-header"]
