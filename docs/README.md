# sqlib documentation

Start with the task you have:

| Task | Page |
| --- | --- |
| Run sqlib locally | [Running and configuring](guides/running-and-configuring.md), or the [quick start](../README.md#quick-start) |
| Run a saved query over HTTP | [REST API walkthrough](guides/rest-api-walkthrough.md) |
| Run a query with no server | [Command line](guides/cli.md) |
| Connect an MCP client | [MCP clients](guides/mcp-clients.md) |
| Publish an OGC service | [Publishing an OGC API Features service](guides/publishing-ogc-collections.md) |
| Write and run rules | [Rules and SRL](guides/rules-and-srl.md) |
| Deploy the image | [Deploying](guides/deploying.md) |
| Look up a setting | [Configuration](reference/configuration.md) and [feature flags](reference/feature-flags.md) |

[Concepts](concepts.md) defines Library, Query, QueryGroup, DataGraph,
TupleSet, ArgumentSet, RuleSet and the other terms that the rest of the pages
use.

## Guides

Each guide covers one task.

- [Running sqlib locally and pointing it at a store](guides/running-and-configuring.md): start a server, and choose where the library lives and what queries run against.
- [A worked REST example: pinned query versions and ETL output](guides/rest-api-walkthrough.md): create a library, save a parameterised query and run it over HTTP.
- [Query groups: chaining queries](guides/query-groups.md): chain queries on the canvas, and send the results of one query into the next.
- [Notebooks: prose, cells and named results](guides/notebooks.md): write a runnable notebook about a library, with prose between the queries and a name for each result.
- [Authoring and running SPARQL-RL rules](guides/rules-and-srl.md): write SPARQL-RL rules and run them against a graph.
- [Connecting an MCP client](guides/mcp-clients.md): connect an MCP client to the server, and see which tools it gets.
- [Publishing queries as tools](guides/publishing-tools.md): publish the queries of a library as MCP tools and HTTP routes for an application.
- [Publishing an OGC API Features service](guides/publishing-ogc-collections.md): serve pinned queries of a library as an OGC API Features service for QGIS and other map clients, starting from the Buildings starter set.
- [The sqlib command line](guides/cli.md): run queries, ETL jobs and rule sets in one process with the `sqlib` command, with no server.
- [The query bench in a chat client (MCP App)](guides/mcp-app.md): edit, run and save a query inside a chat client, teach SPARQL rules there with a lesson library, and test this locally.
- [Exporting a library as a static bundle](guides/static-export.md): export a library as a self-contained page that runs without the server.
- [Running a bundle from .NET](guides/dotnet-runtime.md): run the queries of an exported bundle from a .NET application, and keep the .NET library in step with the TypeScript runtime.
- [Testing and conformance reports](guides/testing-and-conformance.md): attach tests to a query or rule set, and run a conformance suite.
- [ETL: what enabling it grants](guides/etl.md): build RDF from tabular sources with DuckDB SQL.
- [Prefixes](guides/prefixes.md): manage namespace prefixes across a library.
- [Deploying the server image and the web UI](guides/deploying.md): run the container image and the static web app in production.
- [Observability](guides/observability.md): send traces, metrics and logs to a collector, and find slow queries.

## Reference

- [Configuration reference](reference/configuration.md): each environment variable, its default and its effect.
- [Feature flags](reference/feature-flags.md): each feature flag, its environment variable, its default and what it turns off.
- [Entity model reference](reference/entity-model.md): each entity type, its fields and its relationships.
- [List paging](reference/list-paging.md): the query parameters that page, filter and sort a list route.
- [OGC API Features reference](reference/ogc-api-features.md): the routes, reserved variable names and request parameters of an OGC service.
- [SRL language reference](reference/srl-language.md): SRL syntax, constructs and constraints.
- [Scripts reference](reference/scripts.md): the package scripts and the scripts under `scripts/`, and what each one runs.

## Explanation

- [Architecture](explanation/architecture.md): the packages, the process that runs each one, and the path of a request.
- [Versioning and immutability](explanation/versioning-and-immutability.md): why each entity has a stable pointer and immutable versions, and what this gives you.
- [Environments](explanation/environments.md): named version pointers (dev, prod) in a library, how a run resolves them, and who can move them.
- [Storage and caching](explanation/storage-and-caching.md): where the library and the auth store live (SQLite by default), how the query backends compare, and what the in-memory cache does.
- [Security model](explanation/security-model.md): what the auth layer enforces, what it leaves open, and the reasons.
- [RDF Patch: what an update would do](explanation/rdf-patch.md): how sqlib calculates the effect of an update query before it applies it.
- [Inline inputs and the rail](explanation/inline-inputs-and-the-rail.md): where a saved input lives, why a graph pasted into a call is saved as a data graph, and what the rail shows about the source of each input.

## Design records

- [Design: the sqlib MCP App — a query bench in the chat](design/mcp-app.md): a query bench that a chat client
  shows inline (MCP Apps, SEP-1865). The queries of a session are saved as
  library entities. The MVP is built; see [The query bench in a chat client (MCP App)](guides/mcp-app.md).
- [Design: where the assistant runs, and who pays for it](design/assistant-surfaces.md): the places
  where a Claude conversation can run (MCP connector, in the app with the key of
  a user, hosted on the sqlib key, local on the subscription of a user), why the
  hosted surface does not use a subscription, and which code serves each one.
- [Design: authentication, identity providers and who gets a token](design/auth-architecture.md): one
  authorization server in front of sqlib, with sqlib as a resource server only.
  It covers how people, MCP clients and unattended applications get a token, why
  Google and GitHub sign-in need a broker, and why auth is free and in core.
- [design/webmcp.md](design/webmcp.md): WebMCP page tools, so an agent in
  ChatGPT desktop edits drafts and query groups on the open screen. It lists the
  tools, the code each one calls, and the agent highlight. Proposed, unbuilt.

## Examples

- [OGC API Features starter sets](examples/ogc/README.md): two starter sets of OGC service
  queries over five buildings, one for any SPARQL backend and one for Jena with
  a text index.

[Writing style](writing-style.md) gives the rules for the prose of these
pages, the package READMEs, commit messages and code comments. [Writing READMEs and documentation](writing-guidelines.md) gives what a
README or a page covers, and how to check it against the version it describes.

[CONTRIBUTING.md](../CONTRIBUTING.md) gives contributor setup, the CI checks and
the commit conventions. [SECURITY.md](../SECURITY.md) tells you how to report a
vulnerability, and describes the security posture of a deployment.
