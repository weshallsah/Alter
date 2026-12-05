# One image for api, worker, web and the one-off migrate job.
# docker-compose.yml picks the command per service.
FROM node:22-slim

RUN npm install -g pnpm@12.18.0 && mkdir /repo && chown node:node /repo
USER node
WORKDIR /repo

# Manifests first, so the install layer is reused until dependencies change.
COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY --chown=node:node packages/core/package.json packages/core/
COPY --chown=node:node packages/db/package.json packages/db/
COPY --chown=node:node packages/chain/package.json packages/chain/
COPY --chown=node:node apps/api/package.json apps/api/
COPY --chown=node:node apps/worker/package.json apps/worker/
COPY --chown=node:node apps/web/package.json apps/web/
COPY --chown=node:node contracts/package.json contracts/
COPY --chown=node:node scripts/package.json scripts/

# contracts and scripts are not needed at runtime, so they are filtered out.
RUN pnpm install --frozen-lockfile \
    --filter "@alter/api..." --filter "@alter/worker..." --filter "@alter/web..."

COPY --chown=node:node packages packages
COPY --chown=node:node apps apps

ENV NEXT_TELEMETRY_DISABLED=1
# Public web values are inlined at build time, so they come in as build args.
ARG NEXT_PUBLIC_WC_PROJECT_ID=""
ARG NEXT_PUBLIC_HEDERA_NETWORK=testnet
ENV NEXT_PUBLIC_WC_PROJECT_ID=$NEXT_PUBLIC_WC_PROJECT_ID NEXT_PUBLIC_HEDERA_NETWORK=$NEXT_PUBLIC_HEDERA_NETWORK
RUN pnpm --filter "@alter/api..." --filter "@alter/worker..." --filter "@alter/web..." build

ENV NODE_ENV=production

COPY --chown=node:node deploy deploy
CMD ["sh", "deploy/start.sh"]
