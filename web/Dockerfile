# BeepMyDevice web dashboard: Node builds the bundle, nginx serves it.
#
#   docker build -t beepmydevice-web ./web
#   docker run -p 8080:80 beepmydevice-web

# Base images are pinned by digest, so two builds of one commit are the same
# (DEP-007); bump the tag and digest together, deliberately:
#   docker pull node:24-alpine && docker image inspect node:24-alpine --format '{{index .RepoDigests 0}}'

# --- build ------------------------------------------------------------------
# Node 24, the active LTS.
FROM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS build

WORKDIR /app

COPY package.json package-lock.json* ./

RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY . .

# Baked in at build time. The defaults (src/config/env.ts) use /api/v1 and
# /ws/status on the same origin, which nginx proxies.
ARG VITE_API_BASE_URL
ARG VITE_WS_URL
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL \
    VITE_WS_URL=$VITE_WS_URL

# A release build refuses legal/documents.json while it still holds a
# [PLACEHOLDER] (R-003): the image is what gets deployed. For a local image
# before the owner has filled them, and only then:
#   docker build --build-arg ALLOW_LEGAL_PLACEHOLDERS=true -t beepmydevice-web ./web
# Exactly true or false, anything else fails the build, so the label below
# always says which build ran ("yes" would otherwise build a release image
# labelled "yes").
ARG ALLOW_LEGAL_PLACEHOLDERS=false
RUN case "$ALLOW_LEGAL_PLACEHOLDERS" in \
      true) \
        echo "WARNING: ALLOW_LEGAL_PLACEHOLDERS=true; this image must not be deployed." && npm run build ;; \
      false) \
        npm run build:release ;; \
      *) \
        echo "ALLOW_LEGAL_PLACEHOLDERS must be true or false, not '$ALLOW_LEGAL_PLACEHOLDERS'." >&2; exit 1 ;; \
    esac

# --- serve ------------------------------------------------------------------
# nginx 1.30, the stable branch.
FROM nginx:1.30-alpine@sha256:8eb04fe3b385090e9aa02961f77398ad09b6bf33ab07f6669a5bb7acce22c0d3 AS serve

COPY --from=build /app/dist /usr/share/nginx/html

# Marks the image so a deploy can refuse one built with placeholder legal
# documents:  docker image inspect --format \
#   '{{ index .Config.Labels "org.beepmydevice.legal-placeholders" }}' beepmydevice-web
# An ARG is scoped to its stage, so it is declared again here; the build stage
# has already refused any value but true or false.
ARG ALLOW_LEGAL_PLACEHOLDERS=false
LABEL org.beepmydevice.legal-placeholders=$ALLOW_LEGAL_PLACEHOLDERS

# templates/, not conf.d/: envsubst runs on start, so the API address is a
# deployment setting.
COPY templates/ /etc/nginx/templates/

# API_UPSTREAM is where to connect (host:port); API_HOST is the Host header and
# TLS SNI. See templates/default.conf.template.
ENV API_UPSTREAM=api:8000
ENV API_SCHEME=http
ENV API_HOST=api

# Extra Content-Security-Policy connect-src origins (templates/snippets/
# security-headers.conf.template). Empty is right for the default build, whose
# API and socket are this origin, proxied above. A build with an absolute
# VITE_API_BASE_URL or VITE_WS_URL must list those origins here, space
# separated, or the browser blocks every request:
#   CSP_CONNECT_SRC="https://api.example.com wss://api.example.com"
ENV CSP_CONNECT_SRC=""

# Only substitute API_* and CSP_*, or envsubst blanks nginx's own $-variables.
# (A variable must be defined to be substituted, hence the empty default above.)
ENV NGINX_ENVSUBST_FILTER="^(API_|CSP_)"

EXPOSE 80

# 127.0.0.1, not localhost (::1 may be unbound); -O /dev/null, not --spider
# (BusyBox wget); generous retries to avoid a restart loop.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=5 \
  CMD wget --quiet --tries=1 -O /dev/null http://127.0.0.1:80/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
