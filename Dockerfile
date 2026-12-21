# syntax=docker/dockerfile:1.7

# ── deps ─────────────────────────────────────────────────────────────────────
# One `npm ci` for the whole workspace. argon2 and sharp both ship prebuilt
# binaries for linux-musl (`@img/sharp-linuxmusl-x64`); the toolchain below is
# the fallback if npm decides to compile either.
FROM node:26-alpine AS deps
WORKDIR /app
RUN apk add --no-cache python3 make g++
COPY package.json package-lock.json turbo.json ./
COPY apps/api/package.json apps/api/
COPY apps/dashboard/package.json apps/dashboard/
COPY packages/eslint-config/package.json packages/eslint-config/
COPY packages/typescript-config/package.json packages/typescript-config/
RUN --mount=type=cache,target=/root/.npm npm ci

# ── build ────────────────────────────────────────────────────────────────────
# Dashboard first (the API's turbo build depends on it), then the API and the
# compiled operator scripts: the migration and the account commands. Nothing
# here reads runtime configuration.
FROM deps AS build
COPY . .
ENV NODE_ENV=production
# `tsconfig.migrate.json` rather than `tsconfig.scripts.json`: the runtime layer
# copies `apps/api/dist` whole, and the other two scripts — the OpenAPI
# generator and the Swagger app it boots — are developer tools with no place in
# a production image.
RUN npm run build -w apps/dashboard \
 && npm run build -w apps/api \
 && npx --workspace apps/api tsc -p tsconfig.migrate.json

# ── prod-deps ────────────────────────────────────────────────────────────────
# Only what `apps/api` needs at run time — its own workspace, and neither the
# root's tooling nor the dashboard's. The dashboard is a build-time dependency
# of this image and nothing else: what it contributes at run time is the `dist`
# copied from `build`, and installing React, its router and its icon set beside
# that would be shipping the pieces the bundle is already made of.
FROM deps AS prod-deps
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev -w apps/api --include-workspace-root=false
# npm hoists to the root what it can and nests in `apps/api/node_modules` what
# conflicts with another workspace's version — today `file-type` and the MCP
# SDK (`@modelcontextprotocol/sdk`), which the API pins apart from the copy the
# root's tooling pulls in. Both directories are carried. The `mkdir` keeps the
# runtime COPY unconditional should a later lockfile hoist everything again.
RUN mkdir -p apps/api/node_modules

# ── runtime ──────────────────────────────────────────────────────────────────
FROM node:26-alpine AS runtime
WORKDIR /app
# The commit this image was built from, which the release workflow passes as
# `REVISION=${{ github.sha }}`. Baked into the environment so `GET /api/v1/about`
# can tell two `sha-` tagged images of one version apart; a build that passes
# nothing reports no revision rather than a wrong one.
ARG REVISION=
ENV NODE_ENV=production \
    PORT=3000 \
    DASHBOARD_DIST=/app/apps/dashboard/dist \
    BUILD_REVISION=$REVISION
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node apps/api/package.json ./apps/api/
COPY --from=build --chown=node:node /app/apps/api/dist ./apps/api/dist
COPY --from=build --chown=node:node /app/apps/dashboard/dist ./apps/dashboard/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz >/dev/null || exit 1
CMD ["node", "apps/api/dist/main.js"]
