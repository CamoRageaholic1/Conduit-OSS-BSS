# Multi-stage build for the Conduit BSS API.
# Built from REPO ROOT (not api/) so the workspace package-lock.json and
# all workspace package.jsons are available to `npm ci`.
#
# Build with:  docker build -t conduit-api -f api/Dockerfile .
# Run with:    docker run --rm -p 3000:3000 -p 3001:3001 \
#                -e DATABASE_URL=... -e TEMPORAL_ADDRESS=... \
#                -e STRIPE_SECRET_KEY=... -e STRIPE_WEBHOOK_SECRET=... \
#                conduit-api

# ── Stage 1: deps + build ────────────────────────────────────────────
FROM node:22-slim AS builder

WORKDIR /repo

# Copy the workspace plumbing first so this layer caches well when only
# source code (not deps) changes.
COPY package.json package-lock.json ./
COPY api/package.json api/package.json
COPY web/package.json web/package.json

# npm ci installs ALL workspaces hoisted at the root. That's fine for the
# builder stage; we strip dev deps in the runtime stage below.
RUN npm ci --include=dev

# Now the API source.
COPY api/tsconfig.json api/tsconfig.json
COPY api/src api/src

# Compile TypeScript -> dist/. tsx is great for dev but we want an
# AOT-compiled bundle in prod for faster startup + no compiler in image.
RUN npm run build --workspace=api

# ── Stage 2: prod runtime ────────────────────────────────────────────
FROM node:22-slim AS runtime

# Drop privileges. node:22-slim ships with a non-root 'node' user.
USER node
WORKDIR /app

# Copy just what we need to run: workspace metadata, lockfile, the api
# package.json, and the compiled output. Install production deps only.
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node api/package.json api/package.json
COPY --chown=node:node web/package.json web/package.json

RUN npm ci --omit=dev --workspace=api --include-workspace-root

COPY --chown=node:node --from=builder /repo/api/dist api/dist

ENV NODE_ENV=production
EXPOSE 3000 3001

# Health check is the API's own /health endpoint. Docker spaces out the
# checks once the container is up; the start-period gives the server a
# bit of slack to finish booting.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://localhost:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "api/dist/index.js"]
