# tallyroll-app: the Next.js app at /app, standalone. Build context: the repository root.
#   docker build --platform linux/amd64 -f apps/app/Dockerfile -t ghcr.io/dotlabshq/tallyroll-app:<tag> .
# No secret and no address is compiled in: the realm's addresses, the agent service and the
# public origin are read at run time (lib/server.ts, lib/agent/service.ts).

FROM node:24-slim AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY apps/app/package.json ./apps/app/
COPY apps/api/package.json ./apps/api/
COPY packages/flows/package.json ./packages/flows/
RUN pnpm install --frozen-lockfile --filter @tallyroll/app...
COPY packages/flows ./packages/flows
COPY apps/app ./apps/app
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @tallyroll/app build

FROM node:24-slim
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
WORKDIR /app
# Standalone output keeps the workspace layout: the server is apps/app/server.js.
COPY --from=build --chown=node:node /repo/apps/app/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/app/.next/static ./apps/app/.next/static
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
USER node
EXPOSE 3000
CMD ["node", "apps/app/server.js"]
