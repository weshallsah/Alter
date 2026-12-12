# Local compose only: production web runs on Vercel. Build from the repo root:
#   docker build -f deploy/web.Dockerfile .
FROM node:22-slim
RUN npm install -g pnpm@12.18.0 && mkdir /repo && chown node:node /repo
USER node
WORKDIR /repo
COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY --chown=node:node packages/core/package.json packages/core/
COPY --chown=node:node packages/db/package.json packages/db/
COPY --chown=node:node packages/chain/package.json packages/chain/
COPY --chown=node:node apps/api/package.json apps/api/
COPY --chown=node:node apps/worker/package.json apps/worker/
COPY --chown=node:node apps/web/package.json apps/web/
COPY --chown=node:node contracts/package.json contracts/
COPY --chown=node:node scripts/package.json scripts/
RUN pnpm install --frozen-lockfile --filter "@alter/web..."
COPY --chown=node:node packages/core packages/core
COPY --chown=node:node packages/chain packages/chain
COPY --chown=node:node apps/web apps/web
ENV NEXT_TELEMETRY_DISABLED=1
# Public values are inlined at build time; API_URL is read again at run time.
ARG NEXT_PUBLIC_V2_ROUTER=""
ARG NEXT_PUBLIC_WETH=""
ARG NEXT_PUBLIC_BASESCAN_URL=""
ARG NEXT_PUBLIC_BUILDER_CODE=""
ARG NEXT_PUBLIC_WC_PROJECT_ID=""
ARG API_URL=http://api:3001
ENV NEXT_PUBLIC_V2_ROUTER=$NEXT_PUBLIC_V2_ROUTER NEXT_PUBLIC_WETH=$NEXT_PUBLIC_WETH NEXT_PUBLIC_BASESCAN_URL=$NEXT_PUBLIC_BASESCAN_URL NEXT_PUBLIC_BUILDER_CODE=$NEXT_PUBLIC_BUILDER_CODE NEXT_PUBLIC_WC_PROJECT_ID=$NEXT_PUBLIC_WC_PROJECT_ID API_URL=$API_URL
RUN pnpm --filter "@alter/web..." build
ENV NODE_ENV=production
WORKDIR /repo/apps/web
CMD ["./node_modules/.bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
