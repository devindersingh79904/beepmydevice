# check=skip=SecretsUsedInArgOrEnv
#
# The VITE_FIREBASE_* args trip that check by name but are public: Vite inlines
# them into the bundle. Real secrets live in backend/.env.

# BeepMyDevice web dashboard: Node builds the bundle, nginx serves it.
#
#   docker build -t beepmydevice-web ./web
#   docker run -p 8080:80 beepmydevice-web

# --- build ------------------------------------------------------------------
FROM node:20.11-alpine AS build

WORKDIR /app

COPY package.json package-lock.json* ./

RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY . .

# Baked in at build time. The defaults (src/config/env.ts) use /api/v1 and
# /ws/status on the same origin, which nginx proxies.
ARG VITE_API_BASE_URL
ARG VITE_WS_URL
ARG VITE_FIREBASE_API_KEY
ARG VITE_FIREBASE_AUTH_DOMAIN
ARG VITE_FIREBASE_PROJECT_ID
ARG VITE_FIREBASE_STORAGE_BUCKET
ARG VITE_FIREBASE_MESSAGING_SENDER_ID
ARG VITE_FIREBASE_APP_ID
ARG VITE_FIREBASE_VAPID_KEY
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL \
    VITE_WS_URL=$VITE_WS_URL \
    VITE_FIREBASE_API_KEY=$VITE_FIREBASE_API_KEY \
    VITE_FIREBASE_AUTH_DOMAIN=$VITE_FIREBASE_AUTH_DOMAIN \
    VITE_FIREBASE_PROJECT_ID=$VITE_FIREBASE_PROJECT_ID \
    VITE_FIREBASE_STORAGE_BUCKET=$VITE_FIREBASE_STORAGE_BUCKET \
    VITE_FIREBASE_MESSAGING_SENDER_ID=$VITE_FIREBASE_MESSAGING_SENDER_ID \
    VITE_FIREBASE_APP_ID=$VITE_FIREBASE_APP_ID \
    VITE_FIREBASE_VAPID_KEY=$VITE_FIREBASE_VAPID_KEY

RUN npm run build

# --- serve ------------------------------------------------------------------
FROM nginx:1.25-alpine AS serve

COPY --from=build /app/dist /usr/share/nginx/html

# templates/, not conf.d/: envsubst runs on start, so the API address is a
# deployment setting.
COPY templates/ /etc/nginx/templates/

# API_UPSTREAM is where to connect (host:port); API_HOST is the Host header and
# TLS SNI. See templates/default.conf.template.
ENV API_UPSTREAM=api:8000
ENV API_SCHEME=http
ENV API_HOST=api

# Only substitute API_*, or envsubst blanks nginx's own $-variables.
ENV NGINX_ENVSUBST_FILTER="^API_"

EXPOSE 80

# 127.0.0.1, not localhost (::1 may be unbound); -O /dev/null, not --spider
# (BusyBox wget); generous retries to avoid a restart loop.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=5 \
  CMD wget --quiet --tries=1 -O /dev/null http://127.0.0.1:80/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
