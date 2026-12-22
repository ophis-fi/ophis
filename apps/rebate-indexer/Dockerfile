# syntax=docker/dockerfile:1.7

FROM node:24-alpine3.25@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS deps
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY patches/ patches/
COPY apps/rebate-indexer/package.json apps/rebate-indexer/
COPY packages/sdk/package.json packages/sdk/
# --ignore-scripts: do NOT run dependency lifecycle (postinstall) scripts inside the
# image build — this service runs the monthly WETH rebate batch, so a compromised
# transitive dep must not execute arbitrary code here. The indexer has no native deps
# that need build scripts (tsx/esbuild ship their native binary via platform-specific
# optional-dependency packages, which work at runtime without their postinstall).
RUN pnpm install --frozen-lockfile --ignore-scripts --filter @ophis/rebate-indexer...

FROM deps AS build
COPY apps/rebate-indexer apps/rebate-indexer
COPY packages/sdk packages/sdk
COPY tsconfig.base.json ./
RUN pnpm --filter @ophis/rebate-indexer typecheck
# Reinstall from the build store to leave test tooling out of the service.
RUN rm -rf node_modules apps/rebate-indexer/node_modules \
    && pnpm install --offline --prod --frozen-lockfile --ignore-scripts --filter @ophis/rebate-indexer...

FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS runtime
RUN apk add --no-cache --upgrade 'busybox>=1.38.0-r13' libstdc++ tini \
    && addgroup -g 1000 node && adduser -D -u 1000 -G node node
COPY --from=build /usr/local/bin/node /usr/local/bin/node
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app /app
WORKDIR /app/apps/rebate-indexer
EXPOSE 8080
USER node
HEALTHCHECK --start-period=90s --timeout=5s CMD wget -q -Y off -O /dev/null "http://127.0.0.1:${API_PORT:-8080}/health" || exit 1
ENTRYPOINT ["tini","--"]
CMD ["node","--import","tsx","src/index.ts"]
