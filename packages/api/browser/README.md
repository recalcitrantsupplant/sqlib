# The API in a browser Worker

This directory builds the sqlib API to run in a dedicated Web Worker, with no
server. `scripts/build-static-site.sh` builds sqlib as a static site with it,
and CI publishes that site as the `sqlib-static` image (`Dockerfile.static`).
The site carries no library. The Rail demo adds its library and settings
(`demo/scripts/build-browser-site.sh`).

## A site's library and settings

A site adds two files beside the Worker. Both are optional.

| File | Use | Without it |
| --- | --- | --- |
| `sqlib-api/library.sqlite` | The library a visitor starts from: a sqlib SQLite store | An empty library, with only the System library |
| `sqlib-api/library.sqlite.gz` | The same library, gzipped. The Worker reads it in place of `library.sqlite` when it is there | `library.sqlite` |
| `sqlib-api/site.json` | Settings applied over the bundle's, and files the API reads, such as demo people and grants | Auth off and writes open |

`site-config.mjs` writes `site.json` from a server env file:

```sh
node browser/site-config.mjs --env demo/server.env --people demo/people.json \
  --grants demo/grants.ttl [--etl-output DIR] [--read-only] > site/sqlib-api/site.json
```

It replaces the env file's paths with the Worker's (`paths.mjs`), and drops
the settings that only a server uses, such as the port. By default the site is
writable: see below.

A visitor can also open a library file in the running site, from the
"Library in this browser" menu in the rail. The Worker keeps the file in OPFS
and starts from it in place of the site's library, until "Reset library". A
file the API cannot start on is dropped, and the next load starts from the
site's library.

## How it works

The bundle is the API from `src/index.ts`, unchanged. Fastify starts in the
Worker with no socket. Each request from the page goes through
`app.inject()`, so the API's own routes, schemas and hooks answer it.

`build.mjs` bundles it with esbuild and replaces the Node built-ins:

| Node module | In the Worker |
| --- | --- |
| `node:sqlite` | `shims/sqlite.mjs`, on `@sqlite.org/sqlite-wasm` (`oo1`, synchronous) |
| `fs`, `fs/promises` | `shims/fs.mjs`, an in-memory file system. The system-store assets, and the files in `site.json` (people, grants, ETL output), are seeded into it |
| `http`, `https` | `shims/http.mjs`, the request and response objects that `light-my-request` needs |
| `crypto` | `shims/crypto.mjs`: Web Crypto, and `@noble/hashes` for the synchronous `createHash` |
| `stream`, `events` | `readable-stream` and `events` from npm |
| `undici` | `shims/undici.mjs`, the browser's `fetch` |
| `worker_threads` | `shims/worker_threads.mjs`. The build sets `SQLIB_QUERY_WORKERS=0` |
| `pino` | `shims/pino.cjs`, a console logger |
| `@duckdb/node-api` | `shims/duckdb.mjs`, on `@duckdb/duckdb-wasm`, in a nested Worker started on the first ETL call |
| everything else | `unenv` |

Swagger, the assistant, OpenTelemetry and `pino-pretty` are left out.
`process.env` starts from `browserEnv()` in `build.mjs`: auth off, writes
open, and the store under `/opt/sqlib`. The Worker applies a site's
`site.json` over it before the API starts.

## Build

```sh
node browser/build.mjs [outdir]     # default: dist-browser/
```

The outdir holds:

| File | Size, gzip | Loaded |
| --- | --- | --- |
| `sqlib-api-worker.js` | 1.03 MB | At start |
| `oxigraph.wasm` | 1.51 MB | At start |
| `sqlite3.wasm` | 0.41 MB | At start |
| `sqlib-duckdb.js` | 0.05 MB | On the first ETL call |

A site may serve `library.sqlite`, `library.sqlite.gz` and `site.json` beside them. duckdb-wasm itself
(`duckdb-eh.wasm`, 34 MB, 7.6 MB gzip) comes from jsDelivr by default, because
one file of that size is larger than some static hosts accept. Set
`duckdbBaseUrl` to serve it from elsewhere.

| Setting | Use |
| --- | --- |
| `SQLIB_BROWSER_MINIFY=false` | Do not minify |
| `SQLIB_BROWSER_META=<file>` | Write the esbuild metafile, to see what takes the space |

## The protocol

`protocol.ts` defines the messages. The page sends `init` once, with the URLs
of the library, the site settings and the WebAssembly, the API base URL that
the page uses, and the bytes of a library file the visitor opened, if any.
The Worker sets `SQLIB_OGC_BASE_URL` from it, so OGC API Features links lead
back to the Worker. The Worker answers `ready` or `failed`.
After that, each `request` gets one `response`, with the status, headers and
body bytes. `packages/web/src/lib/browserApi.ts` is the client in the web app.

## Writable, and kept in the browser

A site is writable. A visitor can edit any item and create libraries, and
their changes stay in that browser. Nothing they change reaches another
visitor.

| Part | How |
| --- | --- |
| Writes | With no `site.json`, auth is off. `site-config.mjs` sets `SQLIB_READ_ONLY=false`, `SQLIB_DEMO_WRITABLE=true` in demo mode (see `src/config/demoMode.ts`), and `SQLIB_AUTH_ALLOW_LIBRARY_CREATE=all` |
| Grants | `demo-grants.mjs` adds write and delete on every library in the grants file, and ad hoc updates on every backend in it |
| ETL | Open to every visitor in a demo, because duckdb-wasm runs the SQL in their browser. `site-config.mjs` sets `FEATURE_PLAYGROUND_ETL` to the value of `FEATURE_ETL`, because Run on a writable site calls the playground route. On a server, ETL SQL stays administrator-only |
| Storage | The Worker keeps its SQLite databases in OPFS (the `opfs-sahpool` VFS) |
| A new library or settings | The Worker keeps the SHA-256 of the library file and `site.json` the stored databases came from. When the site ships a different one, it deletes them and starts again |
| Reset | "Reset library" in the "Library in this browser" menu deletes them, and any opened file, and reloads |

`site-config.mjs --read-only` (or `SQLIB_BROWSER_READ_ONLY=true` for the Rail
demo's script) writes a read-only site instead.

## Limits

- One request runs at a time. The web app restarts the Worker when a request
  takes more than 60 s.
- Queries on an outside endpoint go from the visitor's browser. The endpoint
  must send CORS headers, and an HTTPS page cannot call an `http://` endpoint.
- MCP, published tools for outside clients and sign-in need a server and are
  not in this build.
- Every graph in the library is downloaded to every visitor. Graph access
  rules are shown, but the data is in the visitor's browser.
- OPFS is held by one tab at a time. A second tab of the same site runs on a
  copy in memory, and its changes go when it closes. This is not tested.
- ETL output files are in the Worker's in-memory file system, so a reload
  loses them. The runs that name them stay.
- A browser with no OPFS keeps nothing, and the menu has no reset. A file
  the visitor opens there lasts until the page reloads.

## Tests

The scripts in `test/` run in headless Chromium through Playwright.
`scripts/ci/browser-demo.sh` runs the first four in CI.

| Script | Checks |
| --- | --- |
| `parity.mjs <dist> <server URL>` | The same calls to a server and to the Worker give the same status and body |
| `site.mjs <site> <out> [route ...]` | Screens load with no error and no request to another origin |
| `runs.mjs <site> <out> <route> ...` | Run works on each screen |
| `etl.mjs <site> <out> <job name> ...` | The rail opens ETL, each job runs as a guest and gives RDF, and the first job then opens with its own results |
| `smoke.mjs <dist> [route ...]` | Starts the Worker and prints a few responses |
| `duck.mjs <dist> <sql>` | Prints the rows the DuckDB adapter gives for one query |
| `compare.mjs <site A> <site B>` | Times app start and screen changes on two deployments |

`harness.html` is the page that `parity.mjs` and `smoke.mjs` open. Copy it
into the outdir with `library.sqlite` and `site.json`.
