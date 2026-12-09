#!/bin/sh
# Builds sqlib as a static site that needs no server: the web app, and the
# API in a Worker in the visitor's browser (packages/api/browser). The site
# carries no library. It starts with an empty one, with auth off and writes
# open, until a site adds its own files to `sqlib-api/`:
#
# | File | Use |
# | --- | --- |
# | `sqlib-api/library.sqlite` | The library a visitor starts from |
# | `sqlib-api/site.json` | The API's settings and files, from `packages/api/browser/site-config.mjs` |
#
# A visitor can also open a library file in the running site. See
# packages/api/browser/README.md.
#
# Usage: build-static-site.sh [out-dir]
#
# | Setting | Default | Use |
# | --- | --- | --- |
# | out-dir (argument) | packages/web/.output/public | The site |
# | SITE_BASE | / | The path the site is served under, with both slashes |
# | DUCKDB_BASE_URL | jsDelivr | Where the browser loads duckdb-wasm from, for ETL |
#
# The web app's feature flags come from the FEATURE_* variables in the
# environment, as for `nuxt generate`, and a site can change them in
# `config.json`. Build the workspace packages the API needs first
# (`just _build-deps`).
set -eu

root="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-${root}/packages/web/.output/public}"
site_base="${SITE_BASE:-/}"

(
  cd "${root}/packages/web"
  NUXT_PUBLIC_API_BASE_URL=browser NUXT_APP_BASE_URL="${site_base}" pnpm exec nuxt generate
)
# Two prerendered routes that write one file at once leave the longer file's
# tail after `</html>`, and the browser shows it as text. Stop on such a page.
find "${root}/packages/web/.output/public" -name '*.html' -exec node -e '
  for (const file of process.argv.slice(1)) {
    const html = require("node:fs").readFileSync(file, "utf8").trimEnd();
    if (!html.endsWith("</html>") || html.indexOf("</html>") !== html.length - 7) {
      console.error(`build-static-site: ${file} has text after </html>`);
      process.exitCode = 1;
    }
  }
' {} +
if [ "${out}" != "${root}/packages/web/.output/public" ]; then
  rm -rf "${out}"
  mkdir -p "${out}"
  cp -a "${root}/packages/web/.output/public/." "${out}/"
fi

(cd "${root}/packages/api" && node browser/build.mjs "${out}/sqlib-api")
rm -f "${out}"/sqlib-api/*.map

node -e '
  const [file, duckdb] = process.argv.slice(1);
  const config = { apiBaseUrl: "browser", ...(duckdb ? { duckdbBaseUrl: duckdb } : {}) };
  require("node:fs").writeFileSync(file, JSON.stringify(config, null, 2) + "\n");
' "${out}/config.json" "${DUCKDB_BASE_URL:-}"

# Cache rules for hosts that read a `_headers` file, such as Cloudflare static
# assets. The `_nuxt` files have a content hash in their names. The API files
# do not, so a browser checks them with the ETag on each load.
cat > "${out}/_headers" <<'HEADERS'
/_nuxt/*
  Cache-Control: public, max-age=31536000, immutable
/sqlib-api/*
  Cache-Control: public, max-age=0, must-revalidate
HEADERS

echo "build-static-site: wrote ${out}"
