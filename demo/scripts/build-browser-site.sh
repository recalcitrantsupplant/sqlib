#!/bin/sh
# Builds the Rail demo as a static site that needs no sqlib server: sqlib's
# static site (scripts/build-static-site.sh) with the Rail library, the demo's
# settings, people and grants, and the map page.
#
# Usage: build-browser-site.sh [out-dir]
#
# | Setting | Default | Use |
# | --- | --- | --- |
# | out-dir (argument) | packages/web/.output/public | The site |
# | DEMO_STORE | tmp/demo/store/library.sqlite | The seeded library; seeded when it does not exist |
# | SITE_BASE | / | The path the site is served under, with both slashes |
# | DEMO_ETL_OUTPUT | etl-output beside the store | The seeded ETL runs' output files, which the site carries |
# | DUCKDB_BASE_URL | jsDelivr | Where the browser loads duckdb-wasm from, for ETL |
#
# The site has the map page at `map/`, which reads the Rail library's OGC API
# Features service from the same Worker. The page is in demo/ogc-map, outside
# the pnpm workspace, so this script installs its dependencies.
#
# Serve the result with any static file server, for example
# `node packages/api/browser/test/serve.mjs <out-dir> 3721 200.html`.
set -eu

root="$(cd "$(dirname "$0")/../.." && pwd)"
out="${1:-${root}/packages/web/.output/public}"
store="${DEMO_STORE:-${root}/tmp/demo/store/library.sqlite}"

if [ ! -s "${store}" ]; then
  state="$(dirname "$(dirname "${store}")")"
  rm -rf "${state}"
  DEMO_OGC=true LIBRARY_STORAGE_DIR="$(dirname "${store}")" ETL_OUTPUT_DIR="${state}/etl-output" \
  DEMO_API_DIR="${root}/packages/api" DEMO_API_CMD="node_modules/.bin/tsx src/index.ts" \
    sh "${root}/demo/scripts/seed.sh"
fi

# The static site, with the demo's feature flags in the web app.
(
  set -a
  # shellcheck disable=SC1091
  . "${root}/demo/server.env"
  # A writable site shows the ETL screen when ETL is on, as site-config.mjs
  # sets it for the API. A read-only site does so without this flag.
  if [ "${SQLIB_BROWSER_READ_ONLY:-}" != "true" ]; then FEATURE_PLAYGROUND_ETL="${FEATURE_ETL}"; fi
  set +a
  sh "${root}/scripts/build-static-site.sh" "${out}"
)

# The library, and the settings, people and grants the API starts with.
cp "${store}" "${out}/sqlib-api/library.sqlite"
gzip -9 -n -c "${store}" >"${out}/sqlib-api/library.sqlite.gz"
etl_output="${DEMO_ETL_OUTPUT:-$(dirname "$(dirname "${store}")")/etl-output}"
set -- --env "${root}/demo/server.env" --people "${root}/demo/people.json" --grants "${root}/demo/grants.ttl"
if [ -d "${etl_output}" ]; then set -- "$@" --etl-output "${etl_output}"; fi
if [ "${SQLIB_BROWSER_READ_ONLY:-}" = "true" ]; then set -- "$@" --read-only; fi
node "${root}/packages/api/browser/site-config.mjs" "$@" > "${out}/sqlib-api/site.json"

# The map page, a client of the Rail library's OGC API Features service.
(cd "${root}/demo/ogc-map" && pnpm install --frozen-lockfile && node build.mjs "${out}/map")
printf '{\n  "service": "rail"\n}\n' > "${out}/map/config.json"
node -e '
  const fs = require("node:fs");
  const file = process.argv[1];
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), ogcMap: true }, null, 2) + "\n");
' "${out}/config.json"

echo "build-browser-site: wrote ${out}"
