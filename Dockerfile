# Stage 1: Build the application
#
# Debian (glibc), not Alpine (musl) — see docs/guides/etl.md §6. ETL is a
# plugin host: DuckDB extensions are published per platform, and the community
# extension registry stopped publishing `linux_amd64_musl` at DuckDB v1.5.0
# (measured 2026-09-12: every community extension checked is 404 on musl and
# 200 on linux_amd64 at v1.5.5, while v1.4.3 had both; still so at v2.0.0,
# measured 2026-10-25). On Alpine the whole
# community ecosystem — `webbed`, the XML reader in issue #468, among others —
# is unreachable at the version we run.
#
# The tag tracks Node 26.x rather than pinning a patch: `node:26.3-alpine3.22`
# was three months stale at the time of this change, because a patch+distro tag
# stops receiving base security rebuilds. Pin a digest instead if bit-exact
# reproducibility is wanted.
FROM node:26-bookworm-slim AS builder
WORKDIR /app
ENV NODE_ENV=development

# Install pnpm directly. Corepack was removed from Node core in 25, so
# `corepack enable` is `command not found` on this base image — which is what
# silently broke every image publish after the node 24 -> 26 bump (e9b49db).
# Pinned to the same version as the root package.json `packageManager` field.
RUN npm install --global pnpm@11.1.2

# Copy workspace manifests and TypeScript configs
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY tsconfig.json tsconfig.base.json ./
COPY packages/api/package.json packages/api/package.json
COPY packages/api/tsconfig.json packages/api/tsconfig.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/contracts/tsconfig.json packages/contracts/tsconfig.json
COPY packages/mcp-app/package.json packages/mcp-app/package.json
COPY packages/mcp-app/tsconfig.json packages/mcp-app/tsconfig.json
COPY packages/mcp-server/package.json packages/mcp-server/package.json
COPY packages/mcp-server/tsconfig.json packages/mcp-server/tsconfig.json
COPY packages/rdf-delta/package.json packages/rdf-delta/package.json
COPY packages/rdf-delta/tsconfig.json packages/rdf-delta/tsconfig.json
COPY packages/runtime/package.json packages/runtime/package.json
COPY packages/runtime/tsconfig.json packages/runtime/tsconfig.json
COPY packages/compiler/package.json packages/compiler/package.json
COPY packages/compiler/tsconfig.json packages/compiler/tsconfig.json
COPY packages/runtime-duckdb/package.json packages/runtime-duckdb/package.json
COPY packages/runtime-duckdb/tsconfig.json packages/runtime-duckdb/tsconfig.json
COPY packages/runtime-etl/package.json packages/runtime-etl/package.json
COPY packages/runtime-etl/tsconfig.json packages/runtime-etl/tsconfig.json
COPY packages/runtime-srl/package.json packages/runtime-srl/package.json
COPY packages/runtime-srl/tsconfig.json packages/runtime-srl/tsconfig.json
COPY packages/geojson/package.json packages/geojson/package.json
COPY packages/geojson/tsconfig.json packages/geojson/tsconfig.json
COPY packages/srl/package.json packages/srl/package.json
COPY packages/srl/tsconfig.json packages/srl/tsconfig.json
COPY packages/tools/package.json packages/tools/package.json
COPY packages/tools/tsconfig.json packages/tools/tsconfig.json
COPY packages/types/package.json packages/types/package.json
COPY packages/types/tsconfig.json packages/types/tsconfig.json
COPY packages/web/package.json packages/web/package.json
COPY packages/web/tsconfig.json packages/web/tsconfig.json

# Install all dependencies (including devDependencies for build)
RUN pnpm install --frozen-lockfile

# Repo-level build scripts. `packages/runtime`'s build ends in
# `node ../../scripts/emit-cjs-declarations.mjs`, so the directory has to exist
# in the image or that build — and with it the whole image — fails.
COPY scripts ./scripts

# Copy the rest of the source code
COPY packages/types ./packages/types
COPY packages/contracts ./packages/contracts
COPY packages/rdf-delta ./packages/rdf-delta
COPY packages/runtime ./packages/runtime
COPY packages/compiler ./packages/compiler
COPY packages/runtime-duckdb ./packages/runtime-duckdb
COPY packages/runtime-etl ./packages/runtime-etl
COPY packages/runtime-srl ./packages/runtime-srl
COPY packages/geojson ./packages/geojson
COPY packages/srl ./packages/srl
COPY packages/tools ./packages/tools
COPY packages/api ./packages/api
COPY packages/mcp-app ./packages/mcp-app
COPY packages/mcp-server ./packages/mcp-server

# Build mcp-server and every workspace package it depends on, in topological
# order — the same `pnpm build` a contributor runs, narrowed to what the image
# serves. The trailing `...` selects the package *and its dependencies*, so a
# new workspace dependency is built here without anyone editing this file; it
# still has to be copied above. web is not part of this image (see
# Dockerfile.web), and runtime-oxigraph is not a dependency of anything here.
RUN pnpm --filter "@sparql-query-lib/mcp-server..." build && \
    ls -la packages/api/dist packages/mcp-app/dist/views packages/mcp-app/dist/kit

# Copy otel-setup.js if it exists (it's a JS file, not compiled by TS)
RUN if [ -f packages/api/src/otel-setup.js ]; then \
      cp packages/api/src/otel-setup.js packages/api/dist/otel-setup.js; \
    fi

# Verify the API build output exists
RUN ls -la packages/api/dist

# Stage: Litestream, for SQLite backup to blob storage (docs/guides/deploying.md,
# "Backup to blob storage"). A pinned release, checked against its SHA-256 per
# architecture. The release binary is static, so it runs on the Debian base.
# Fetched with Node because the slim base has no curl. scripts/ci/litestream-it.sh
# pins the same version; change both together.
FROM node:26-bookworm-slim AS litestream
ARG TARGETARCH
RUN set -eu; \
    version=0.5.17; \
    case "${TARGETARCH:-amd64}" in \
      amd64) arch=x86_64; sha=cfb371176d164437ae869f8351cfde49bd1804ae71c61923f75c9cba9c9c006d ;; \
      arm64) arch=arm64;  sha=f8ca4a050095c1efbda2c4365172e61bf9d955ea0d9ac42f448b52e51819baa5 ;; \
      *) echo "No pinned Litestream for ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    url="https://github.com/benbjohnson/litestream/releases/download/v${version}/litestream-${version}-linux-${arch}.tar.gz"; \
    node -e "fetch(process.argv[1]).then(async r => { if (!r.ok) throw new Error(r.status + ' ' + r.url); require('fs').writeFileSync('/tmp/litestream.tar.gz', Buffer.from(await r.arrayBuffer())); })" "$url"; \
    echo "${sha}  /tmp/litestream.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/litestream.tar.gz -C /usr/local/bin litestream; \
    /usr/local/bin/litestream version

# Stage 2: Production image. Debian (glibc) for the reason given on the builder.
FROM node:26-bookworm-slim AS production
WORKDIR /app
LABEL org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production

# Install pnpm directly. Corepack was removed from Node core in 25, so
# `corepack enable` is `command not found` on this base image — which is what
# silently broke every image publish after the node 24 -> 26 bump (e9b49db).
# Pinned to the same version as the root package.json `packageManager` field.
RUN npm install --global pnpm@11.1.2

# Copy workspace configuration
COPY --from=builder /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./


# Copy built packages (dist + package.json)
COPY --from=builder /app/packages/types/package.json ./packages/types/package.json
COPY --from=builder /app/packages/types/dist ./packages/types/dist
COPY --from=builder /app/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=builder /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=builder /app/packages/rdf-delta/package.json ./packages/rdf-delta/package.json
COPY --from=builder /app/packages/rdf-delta/dist ./packages/rdf-delta/dist
COPY --from=builder /app/packages/runtime/package.json ./packages/runtime/package.json
COPY --from=builder /app/packages/runtime/dist ./packages/runtime/dist
COPY --from=builder /app/packages/compiler/package.json ./packages/compiler/package.json
COPY --from=builder /app/packages/compiler/dist ./packages/compiler/dist
COPY --from=builder /app/packages/runtime-duckdb/package.json ./packages/runtime-duckdb/package.json
COPY --from=builder /app/packages/runtime-duckdb/dist ./packages/runtime-duckdb/dist
COPY --from=builder /app/packages/runtime-etl/package.json ./packages/runtime-etl/package.json
COPY --from=builder /app/packages/runtime-etl/dist ./packages/runtime-etl/dist
COPY --from=builder /app/packages/runtime-srl/package.json ./packages/runtime-srl/package.json
COPY --from=builder /app/packages/runtime-srl/dist ./packages/runtime-srl/dist
COPY --from=builder /app/packages/geojson/package.json ./packages/geojson/package.json
COPY --from=builder /app/packages/geojson/dist ./packages/geojson/dist
COPY --from=builder /app/packages/srl/package.json ./packages/srl/package.json
COPY --from=builder /app/packages/srl/dist ./packages/srl/dist
COPY --from=builder /app/packages/tools/package.json ./packages/tools/package.json
COPY --from=builder /app/packages/tools/dist ./packages/tools/dist
COPY --from=builder /app/packages/api/package.json ./packages/api/package.json
COPY --from=builder /app/packages/api/dist ./packages/api/dist
COPY --from=builder /app/packages/api/system-store ./packages/api/system-store
COPY --from=builder /app/packages/mcp-app/package.json ./packages/mcp-app/package.json
COPY --from=builder /app/packages/mcp-app/dist ./packages/mcp-app/dist
COPY --from=builder /app/packages/mcp-server/package.json ./packages/mcp-server/package.json
COPY --from=builder /app/packages/mcp-server/dist ./packages/mcp-server/dist

# Install production dependencies for all workspace packages
# This ensures transitive dependencies of contracts and types are available
RUN pnpm install --prod --frozen-lockfile

# The in-app assistant's AI SDK (`ai`, `@ai-sdk/*`) is an optional dependency of
# the api package. An MCP-only image does not need it: MCP clients bring their
# own model. Build with `--build-arg WITH_ASSISTANT=false` to leave it out; the
# server then logs a warning if FEATURE_ASSISTANT is turned on anyway.
#
# Removed by hand rather than with `pnpm install --no-optional`, because that
# would also drop DuckDB's platform bindings, which are optional too.
ARG WITH_ASSISTANT=true
RUN if [ "$WITH_ASSISTANT" = "false" ]; then \
      rm -rf packages/api/node_modules/ai packages/api/node_modules/@ai-sdk \
        node_modules/.pnpm/ai@* node_modules/.pnpm/@ai-sdk+*; \
    fi

# The base image's libc, as DuckDB itself reports it — the property this image's
# base was chosen for, asserted where a regression is cheap to catch.
#
# A base flipped back to Alpine would still build, still pass every test, and
# still serve: the only symptom would be `INSTALL <ext> FROM community` failing
# with a 404 in somebody's ingestion, weeks later (issue #468). Two seconds at
# build time turns that into a failed build with a reason attached.
#
# Checked here rather than by running the image: `docker run` is broken on the
# CI runner (see the note in scripts/ci/docker-build-push.sh), so a build step
# is what CI can actually execute.
RUN cd /app/packages/api && node --input-type=module -e "\
import { DuckDBInstance } from '@duckdb/node-api'; \
const instance = await DuckDBInstance.create(':memory:'); \
const connection = await instance.connect(); \
const result = await connection.runAndReadAll('SELECT * FROM pragma_platform()'); \
const platform = String(Object.values(result.getRowObjects()[0])[0]); \
console.log('duckdb platform: ' + platform); \
if (platform.includes('musl')) { \
  console.error('This image is musl-based. DuckDB community extensions are not published for ' + platform + ' at this version, so ETL cannot load them — see docs/guides/etl.md §6.'); \
  process.exit(1); \
}"

# Litestream and the entrypoint that runs the server under it when
# SQLIB_SQLITE_REPLICA_URL is set. Unset, the entrypoint runs CMD as before.
COPY --from=litestream /usr/local/bin/litestream /usr/local/bin/litestream
COPY docker/entrypoint.sh /app/docker/entrypoint.sh
RUN litestream version && test -f /app/packages/api/dist/replication/main.js

# The Rail demo (`demo/`) is not in this image. Dockerfile.demo adds it, and
# a container of this image can mount a seeded library instead.

# Remove pnpm files to reduce image size
RUN rm -rf pnpm-lock.yaml pnpm-workspace.yaml

# Default to dual HTTP (API + MCP on one port) in cloud, with override support.
# Valid APP_MODE values: dual-http, api, mcp-http
ENV APP_MODE=dual-http
ENV HTTP_HOST=0.0.0.0
ENV HTTP_PORT=3000
ENV MCP_HTTP_HOST=0.0.0.0
ENV MCP_HTTP_PORT=3333

# `docker run <image>` runs with the defaults of `just`: the SQLite library
# store, every feature flag on, and auth disabled. A deployment overrides any
# of these with its own environment.
#
# Every state directory is under the volume below. The default paths are
# relative to the working directory, which is packages/mcp-server in the
# dual-http and mcp-http modes. That directory is root-owned, so without these
# the node user cannot create its store and the server keeps no data.
ENV INTERNAL_BACKEND_TYPE=sqlite \
    LIBRARY_STORAGE_DIR=/app/packages/api/storage/library-store \
    SQLIB_AUTH_STORE_DIR=/app/packages/api/storage/auth \
    OXIGRAPH_STORAGE_DIR=/app/packages/api/storage/oxigraph \
    ETL_OUTPUT_DIR=/app/packages/api/storage/etl-output \
    SQLIB_AUTH_MODE=disabled

# Every feature flag on, including the ones that are off in the code's own
# defaults (ETL, the assistant, OGC API Features, the SRL extensions). The
# Justfile's `all_features` sets the same list, and
# packages/api/test/deployment/dockerfileDefaults.test.ts checks that both name every
# flag. ETL runs arbitrary DuckDB SQL, so with auth disabled publish the port
# on a network you control only (docs/guides/running-and-configuring.md).
ENV FEATURE_NOTEBOOK=true \
    FEATURE_QUERIES=true \
    FEATURE_QUERY_GROUPS=true \
    FEATURE_RULES_SUITE=true \
    FEATURE_BENCHMARKS=true \
    FEATURE_TESTS=true \
    FEATURE_DATA_GRAPHS=true \
    FEATURE_TUPLE_SETS=true \
    FEATURE_ARGUMENT_SETS=true \
    FEATURE_MCP=true \
    FEATURE_ETL=true \
    FEATURE_BACKENDS=true \
    FEATURE_SETTINGS=true \
    FEATURE_RULES_ALLOW_INVALID_SAVE=true \
    FEATURE_RULE_TUPLES=true \
    FEATURE_RULE_AGGREGATES=true \
    FEATURE_PLAYGROUND_QUERIES=true \
    FEATURE_PLAYGROUND_RULES=true \
    FEATURE_PLAYGROUND_ETL=true \
    FEATURE_ASSISTANT=true \
    FEATURE_OGC=true \
    FEATURE_WEBMCP=true

# Create the storage directory *before* declaring it a volume, owned by the
# `node` user the container runs as (issue #466).
#
# Docker seeds a fresh anonymous or named volume from the image's content at
# that path, ownership included. Left to be created implicitly by VOLUME, the
# directory is root-owned 0755, so the first thing the app does on a fresh
# volume — `mkdir storage/etl-output` as uid 1000 — fails with EACCES. Creating
# the ETL output directory here as well means the default `ETL_OUTPUT_DIR` is
# writable on a fresh volume without the app having to create anything.
#
# This fixes fresh volumes only. A host bind mount, or a named volume that was
# already seeded root-owned by an earlier image, keeps the ownership it has:
# see docs/guides/etl.md §5.
RUN mkdir -p /app/packages/api/storage/etl-output \
    && chown -R node:node /app/packages/api/storage

# Create volume mount point for persistent storage. With SQLite backup to blob
# storage on, no volume is needed: the store lives on the container's own disk
# and is restored from the replica at start.
VOLUME /app/packages/api/storage

# Bake a V8 compile cache into the image.
#
# Node caches the compiled bytecode of every module it loads under
# NODE_COMPILE_CACHE and reuses it on the next run. Populating it here means the
# *first* container to start is already warm, which is what matters for a
# scale-to-zero deployment where most starts are cold starts: it takes ~180ms
# off the import phase of a ~2.8s boot.
#
# Populated by importing the two entrypoints rather than running them: importing
# `packages/api/dist/index.js` does not start a server (it only listens when it
# is the main module), and `dual-http-server.js` only defines functions. That
# covers the import graph both runtime modes share. Telemetry is off for the
# warm-up so the SDK does not start and hold the process open.
#
# Never fatal: a missing or partial cache costs startup time, not correctness,
# and it is not worth failing an image build over.
ENV NODE_COMPILE_CACHE=/app/.v8-compile-cache
RUN mkdir -p /app/.v8-compile-cache \
    && (cd /app/packages/api \
        && OTEL_ENABLED=false node -e "import('./dist/index.js').then(() => process.exit(0))" \
        || echo "warning: could not warm the compile cache for the API entrypoint") \
    && (cd /app/packages/mcp-server \
        && OTEL_ENABLED=false node -e "import('./dist/dual-http-server.js').then(() => process.exit(0))" \
        || echo "warning: could not warm the compile cache for the MCP entrypoint") \
    && chown -R node:node /app/.v8-compile-cache

EXPOSE 3000
EXPOSE 3333

# Switch to non-root user for security
USER node

# Boot API or MCP runtime based on APP_MODE
# Set OTEL_ENABLED=false to disable OpenTelemetry (worth doing for a
# scale-to-zero deployment: it is ~250ms of every cold start).
# Mount a volume to /app/packages/api/storage for persistence:
#   docker run -v sparql-storage:/app/packages/api/storage ...
#
# API mode no longer starts OpenTelemetry with `node --require ./dist/otel-setup.js`:
# `dist/index.js` imports that module itself, so the flag was only ever a second
# route to the same side effect, and the module now uses top-level await (to skip
# loading the SDK when telemetry is off) which `--require` cannot load.
ENTRYPOINT ["/app/docker/entrypoint.sh"]
CMD ["sh", "-c", "case \"${APP_MODE:-dual-http}\" in api) cd /app/packages/api && exec node dist/index.js ;; mcp-http) cd /app/packages/mcp-server && MCP_TRANSPORT=streamable-http NODE_ENV=production exec node dist/cli.js ;; dual-http|*) cd /app/packages/mcp-server && MCP_TRANSPORT=dual-http NODE_ENV=production exec node dist/cli.js ;; esac"]
