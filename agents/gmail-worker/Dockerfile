# syntax=docker/dockerfile:1
#
# G-worker worker: the long-running Gmail sync process (agents/gmail-worker).
# Build from the repo root, which holds the npm workspace and its lockfile:
#   docker build -f agents/gmail-worker/Dockerfile -t gworker-worker .
#
# The same image runs the database migrations (docker-compose.yml `migrate`):
#   node --experimental-strip-types packages/adk/src/db/migrate.ts
#
# There is no build step: @plaintextops/adk ships TypeScript source and Node
# strips the types at runtime, so the image needs Node >= 22.18 (undici 8 needs
# >= 22.19).

ARG NODE_IMAGE=node:22.23-alpine3.24

# --- deps: production dependencies of the worker, adk and the repo root --------
# The root is included because the worker imports `dotenv`, which only the root
# package.json declares (agents/gmail-worker/package.json doesn't list it).
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/adk/package.json packages/adk/
COPY agents/gmail-worker/package.json agents/gmail-worker/
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace gmail-worker --workspace @plaintextops/adk --include-workspace-root \
      --omit=dev --no-audit --no-fund \
 && mkdir -p packages/adk/node_modules agents/gmail-worker/node_modules

# --- runtime ------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=8080 \
    BLOB_LOCAL_DIR=/data/blobs
WORKDIR /app

# node_modules/@plaintextops/adk is a workspace symlink to packages/adk. npm
# nests a package under a workspace when its version differs from the hoisted
# one (adk's drizzle-orm, dotenv, pdf-parse), so those folders come along too.
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages/adk/node_modules ./packages/adk/node_modules
COPY --from=deps /app/agents/gmail-worker/node_modules ./agents/gmail-worker/node_modules
COPY package.json ./
COPY packages/adk/package.json packages/adk/index.js packages/adk/
COPY packages/adk/src packages/adk/src
COPY agents/gmail-worker/package.json agents/gmail-worker/index.js agents/gmail-worker/
COPY agents/gmail-worker/lib agents/gmail-worker/lib

# Local blob store (BLOB_DRIVER=local). Owned by the runtime user so a fresh
# named volume mounted here inherits that ownership.
RUN mkdir -p /data/blobs && chown -R node:node /data

USER node
EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/health >/dev/null || exit 1

# Run node directly (not npm start) so SIGTERM reaches the worker's graceful shutdown.
CMD ["node", "--experimental-strip-types", "--dns-result-order=ipv4first", "agents/gmail-worker/index.js"]
