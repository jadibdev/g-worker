# syntax=docker/dockerfile:1
#
# G-worker web: the Next.js dashboard (packages/dashboard).
# Build from the repo root, which holds the npm workspace and its lockfile:
#   docker build -f packages/dashboard/Dockerfile -t gworker-web .
#
# Next's `output: 'standalone'` traces the server's runtime files, and
# @g-worker/adk and gmail-worker are compiled into the bundle (transpilePackages), so the
# runtime stage carries no workspace sources and no dev dependencies.

ARG NODE_IMAGE=node:22.23-alpine3.24

# --- deps: dashboard + adk dependencies, dev included (needed to build) -------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/adk/package.json packages/adk/
COPY packages/dashboard/package.json packages/dashboard/
COPY agents/gmail-worker/package.json agents/gmail-worker/
# gmail-worker: the Scan & draft route runs the worker's per-account sync in-process.
# The root package supplies `dotenv`, which the worker's index.js imports.
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace dashboard --workspace @g-worker/adk --workspace gmail-worker --include-workspace-root \
      --no-audit --no-fund

# --- build --------------------------------------------------------------------
FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1
COPY packages/adk packages/adk
COPY agents/gmail-worker agents/gmail-worker
COPY packages/dashboard packages/dashboard
# `next build` needs no runtime env: services are built lazily on first request.
RUN npm run build --workspace dashboard

# --- runtime ------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    BLOB_LOCAL_DIR=/data/blobs
WORKDIR /app

COPY --from=build --chown=node:node /app/packages/dashboard/.next/standalone ./
COPY --from=build --chown=node:node /app/packages/dashboard/.next/static ./packages/dashboard/.next/static
COPY --from=build --chown=node:node /app/packages/dashboard/public ./packages/dashboard/public

# Local blob store (BLOB_DRIVER=local), shared with the worker through a volume.
RUN mkdir -p /data/blobs && chown -R node:node /data

USER node
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/api/health >/dev/null || exit 1

CMD ["node", "packages/dashboard/server.js"]
