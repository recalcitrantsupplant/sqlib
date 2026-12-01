# sqlib

sqlib (`sparql-query-lib`) stores versioned SPARQL queries and runs them with
caller-supplied parameters. Use the web UI, the REST API or MCP to author and
run them.

sqlib also stores and runs inference rules written in SPARQL-RL (SRL). It
composes queries into groups, tests and benchmarks them, and exports a library
as a page that runs without the server. Queries run against any SPARQL endpoint
that you configure as a backend, or against an in-process Oxigraph store. By
default sqlib keeps its own state in SQLite files on local disk: the library in
`library.sqlite`, and grants in `auth.sqlite` when auth is on. No database
server is needed.

## Quick start

You need:

- Node 26 (the version in [`.nvmrc`](.nvmrc), which CI and both Docker images
  use).
- pnpm 11.1.2 (pinned by `packageManager` in [`package.json`](package.json)).
  Install it with `npm install --global pnpm@11.1.2`, because Node 25 and later
  ship without corepack.
- [`just`](https://github.com/casey/just) 1.27 or later. The Justfile is the
  only task runner in this repository.
- Docker, only to build or run the container image.

From a clone, run:

```bash
just
```

Open <http://localhost:3001>. The first run installs the dependencies and
builds the packages the API needs, which takes a few minutes.

| Address | What |
| --- | --- |
| <http://localhost:3001> | The web UI |
| <http://localhost:3005> | The REST API. `/` redirects to the OpenAPI browser at `/docs/`, and `GET /health` reports status and auth mode |
| <http://localhost:3005/mcp> | The MCP endpoint, streamable HTTP |

`just` starts every feature flag on, ETL and the assistant included, with auth
disabled: every caller may read and write. With auth disabled and ETL on, any
caller can run arbitrary DuckDB SQL in the server process. For this reason the
API of `just` listens on `127.0.0.1` only. `SQLIB_DEV_HOST=0.0.0.0 just` makes
it listen on every interface. Set it only on a network that you control.
[SECURITY.md](SECURITY.md) describes the posture of a deployment.

The library is in `packages/api/tmp/library-store/library.sqlite`. It survives
a restart; `just clean-local-memory` deletes it. Ctrl-C stops both processes.
[Running and configuring](docs/guides/running-and-configuring.md) lists the
other recipes, stores and settings.

### Try the Rail demo

The Rail demo shows every feature on example data. See
[demo/README.md](demo/README.md).

| Command | Edits |
| --- | --- |
| `just demo` | None. The server is read-only, and is the same for every visitor. Four demo people show what each grant gives |
| `just build-browser-demo` | Allowed. The API runs in the visitor's browser, and keeps each visitor's edits in that browser. "Reset demo" in the account menu deletes them. A new library file in a later build also deletes them |

The browser build has limits, such as one tab at a time:
[packages/api/browser/README.md](packages/api/browser/README.md#limits).

### Run the image with Docker only

```bash
docker build -t sqlib .
docker run --rm -p 127.0.0.1:3000:3000 sqlib
```

The API is then on <http://localhost:3000> and MCP on
<http://localhost:3000/mcp>. The image has no web UI; to use it, run
`just run-frontend http://localhost:3000` from a clone. The image has the same
defaults as `just`: the SQLite store, every feature flag on and auth disabled.
Without a volume, the data is lost when the container is removed.
[Deploying](docs/guides/deploying.md#running-the-image) gives the volume and
the settings that a deployment overrides.

## Limitations to know before you rely on it

- In the default auth mode, `/mcp` and the in-app assistant do no caller
  authorization. Do not expose either to a network that you do not control. See
  [SECURITY.md](SECURITY.md).
- ETL, the assistant and OGC API Features are off in the code's own defaults,
  because ETL runs arbitrary DuckDB SQL. `just` and the image turn them on. A
  deployment of the image that leaves a `FEATURE_*` variable unset gets that
  feature on. The assistant does nothing until a caller supplies a model
  provider, a model and an API key with the request.
- The `oxigraph-persistent` backend type is an in-memory store. sqlib writes it
  to N-Quads at each checkpoint and on shutdown. Its working set must fit in
  memory.
- The static-export runtime supports only query groups that chain SELECT rows.
- The repository is pre-1.0. Releases are tagged: `v0.1.0` is the first, with
  its server image on GHCR. See [CHANGELOG.md](CHANGELOG.md). No compatibility
  guarantee applies to the REST API, the entity model or the SRL syntax. No
  package is published to npm.

## Documentation

- [docs/README.md](docs/README.md): guides, reference and explanation, indexed
  by task.
- [docs/concepts.md](docs/concepts.md): the terms (Library, Query, QueryGroup,
  DataGraph, TupleSet, ArgumentSet, RuleSet) that the other pages use.
- [CONTRIBUTING.md](CONTRIBUTING.md): local setup, the checks that CI runs, and
  commit conventions.
- [SECURITY.md](SECURITY.md): how to report a vulnerability, and the security
  of a deployment.

## Licence

sqlib is released under the [MIT licence](LICENSE).
