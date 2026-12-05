# syntax=docker/dockerfile:1.7
# MeraApnaDoc backend — one image, three roles (Phase 16):
#   API:        docker run <image>                              (default CMD: node dist/main.js)
#   Worker:     docker run <image> node dist/worker.js          (set JOBS_WORKER_ENABLED=true there, false on API)
#   Migrations: docker build --target migrate …; run once per release BEFORE starting the new version
# No secrets are baked in: every setting comes from the environment at run time.

ARG NODE_IMAGE=node:22-bookworm-slim

# ---- deps: full dependency tree from the lockfile (deterministic) ----
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --ignore-scripts

# ---- build: Prisma client for this platform + compiled app, then drop dev dependencies ----
FROM deps AS build
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npx prisma generate && npm run build && npm prune --omit=dev

# ---- migrate: one-off job that applies committed migrations (prisma migrate deploy only — never dev/db push) ----
FROM deps AS migrate
ENV NODE_ENV=production
USER node
CMD ["npx", "prisma", "migrate", "deploy"]

# ---- runtime: production dependencies + compiled code, non-root ----
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    LOG_FORMAT=json \
    PORT=3000
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /app/storage && chown node:node /app/storage
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/prisma/schema.prisma ./prisma/schema.prisma
USER node
EXPOSE 3000
# Node is PID 1 and Nest handles SIGTERM (enableShutdownHooks): readiness → 503, drain, finish jobs, exit.
STOPSIGNAL SIGTERM
# The worker has no HTTP port, so the health check lives in the orchestrator / compose file for the API only:
#   node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/v1/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]
