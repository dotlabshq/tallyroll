# tallyroll-api: the MCP server at /v1/mcp. Build context: the repository root.
#   docker build --platform linux/amd64 -f apps/api/Dockerfile -t ghcr.io/dotlabshq/tallyroll-api:<tag> .
# The source is TypeScript run by tsx in development; the image runs one esbuild bundle (the api,
# @tallyroll/flows and its npm dependencies), so it needs no node_modules. No secret and no
# configuration inside: everything comes from the environment.

FROM node:24-slim AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY apps/api/package.json ./apps/api/
COPY apps/app/package.json ./apps/app/
COPY packages/flows/package.json ./packages/flows/
RUN pnpm install --frozen-lockfile --filter @tallyroll/api...
COPY packages/flows ./packages/flows
COPY apps/api ./apps/api
RUN npx --yes esbuild@0.25.12 apps/api/src/main.ts --bundle --platform=node --format=esm --target=node24 \
      --outfile=/out/main.mjs --sourcemap --legal-comments=none \
      --banner:js="import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);"

FROM node:24-slim
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
WORKDIR /app
COPY --from=build --chown=node:node /out ./
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0
USER node
EXPOSE 3000
CMD ["node", "--enable-source-maps", "main.mjs"]
