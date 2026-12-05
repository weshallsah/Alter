# One image for the api, the worker and the one-off migrate job; deploy/start.sh picks by ALTER_ROLE.
# The web runs on Vercel; deploy/web.Dockerfile builds it for local compose only.
FROM node:22-slim AS base
RUN npm install -g pnpm@12.18.0 && mkdir /repo && chown node:node /repo
USER node
WORKDIR /repo
# Every workspace manifest, so the frozen lockfile matches; only api and worker are installed.
COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY --chown=node:node packages/core/package.json packages/core/
COPY --chown=node:node packages/db/package.json packages/db/
COPY --chown=node:node packages/chain/package.json packages/chain/
COPY --chown=node:node apps/api/package.json apps/api/
COPY --chown=node:node apps/worker/package.json apps/worker/
COPY --chown=node:node apps/web/package.json apps/web/
COPY --chown=node:node contracts/package.json contracts/
COPY --chown=node:node scripts/package.json scripts/

FROM base AS build
RUN pnpm install --frozen-lockfile --filter "@alter/api..." --filter "@alter/worker..."
COPY --chown=node:node packages packages
COPY --chown=node:node apps/api apps/api
COPY --chown=node:node apps/worker apps/worker
RUN pnpm --filter "@alter/api..." --filter "@alter/worker..." build

FROM base AS prod-deps
RUN pnpm install --frozen-lockfile --prod --filter "@alter/api..." --filter "@alter/worker..."

# No pnpm, no sources, no dev dependencies: compiled output and production node_modules only.
FROM node:22-slim AS runtime
ENV NODE_ENV=production
USER node
WORKDIR /repo
COPY --from=prod-deps --chown=node:node /repo /repo
COPY --from=build --chown=node:node /repo/packages/core/dist packages/core/dist
COPY --from=build --chown=node:node /repo/packages/chain/dist packages/chain/dist
COPY --from=build --chown=node:node /repo/packages/chain/samples packages/chain/samples
COPY --from=build --chown=node:node /repo/packages/db/dist packages/db/dist
COPY --from=build --chown=node:node /repo/packages/db/drizzle packages/db/drizzle
COPY --from=build --chown=node:node /repo/apps/api/dist apps/api/dist
COPY --from=build --chown=node:node /repo/apps/worker/dist apps/worker/dist
COPY --chown=node:node deploy/start.sh deploy/start.sh
CMD ["sh", "deploy/start.sh"]
