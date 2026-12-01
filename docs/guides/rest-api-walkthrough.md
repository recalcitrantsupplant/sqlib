# A worked REST example: pinned query versions and ETL output

This walkthrough creates a graph of people, saves a query with a `city`
parameter, and runs it for Perth. The result contains Alice and Cara. It then
runs an ETL job and downloads the RDF that the job writes.

Two conventions in the JSON blocks:

- `{{likeThis}}` is an id from an earlier response. The API makes entity ids. A client stores the
  id it receives and uses it in the next call.
- Blocks marked **rejected** show a request to avoid, with the status and message that the API
  returns. Each one is next to the accepted form of the same request.

Related pages:

- [Connecting an MCP client](mcp-clients.md) describes the query and version model for an agent.
- The [configuration reference](../reference/configuration.md) lists the environment variables.
- [ETL](etl.md) describes what ETL gives a caller when you turn it on.
- [Deploying](deploying.md) lists what to decide before you expose a deployment.

---

## Start a server and set its address

Start sqlib in one of these two ways, and set `SQLIB` to the address it serves:

| How you start it | API address |
| --- | --- |
| `just` in a checkout ([running and configuring](running-and-configuring.md)) | `http://localhost:3005` |
| `docker run -p 127.0.0.1:3000:3000 …` ([deploying](deploying.md#running-the-image)) | `http://localhost:3000` |

```bash
export SQLIB=http://localhost:3005
```

Both ways turn on every feature flag, so the walkthrough needs no other setting.
A server with the code defaults needs these settings. ETL is off in the code
defaults, and its output goes to a directory that the process can write to:

```bash
FEATURE_QUERIES=true
FEATURE_BACKENDS=true
FEATURE_DATA_GRAPHS=true
FEATURE_ETL=true

INTERNAL_BACKEND_TYPE=oxigraph-persistent   # the library's own persistence
LIBRARY_STORAGE_DIR=/app/packages/api/storage/library-store
ETL_OUTPUT_DIR=/app/packages/api/storage/etl-output   # must be writable by the user the process runs as
```

`SQLIB_AUTH_MODE=disabled` (the default) gives each request full access. Use it for development
only. Under `SQLIB_AUTH_MODE=required`, the two ETL routes that take SQL (`POST /etl-jobs/preview`
and `POST /playground/etl/execute`) need administrator access. A valid token is not sufficient.
This walkthrough needs no wider permission than that.

Under `required`, each call needs a bearer token. To get one, sign in to the web app. Then click
**Copy token** on a Code tab, or **Copy API token** in the account menu. Both copy
`export SQLIB_TOKEN='…'`. Paste that line into your terminal, and add
`-H "Authorization: Bearer $SQLIB_TOKEN"` to each call. The snippets on the Code tab already
include that header. The token carries your own grants. It expires with the identity provider's
lifetime for access tokens (60 to 90 minutes on Entra ID). After that, copy a new one.

---

## 1. Create a library

Each entity belongs to a library. Save this body as `create-library.json`:

<!-- example: createLibrary -->
```json
{
  "name": "Example library",
  "description": "Entities for the worked REST example"
}
```

Send it:

```bash
curl -sS -X POST "$SQLIB/libraries" \
  -H 'Content-Type: application/json' \
  -d @create-library.json
```

`201`, with `id`: a `urn:sqlib:library:…`. Keep it. Each step below uses it.

Each later step names its route and gives its body. Send each body in the same way: save it to a
file, put in the ids from earlier responses, and `POST` it to `$SQLIB` and the route.

## 2. Add data to query

A data graph holds RDF that the library owns. A *version* of the data graph holds the content, and
the content cannot change.

<!-- example: createDataGraph -->
```json
{
  "name": "People",
  "isPartOf": ["{{libraryId}}"]
}
```

<!-- example: createDataGraphVersion -->
```json
{
  "contentString": "@prefix ex: <http://example.org/> . ex:alice ex:name \"Alice\" ; ex:city \"Perth\" . ex:bob ex:name \"Bob\" ; ex:city \"Darwin\" . ex:cara ex:name \"Cara\" ; ex:city \"Perth\" .",
  "contentFormat": "text/turtle"
}
```

Send `POST /data-graphs`, then `POST /data-graphs/{{dataGraphId}}/versions`. The version response
has `version: 1` and a `tripleCount`.

## 3. Create a backend to execute against

An `oxigraphMemory` backend is an in-process store, loaded from data graphs. `oxigraphConfig` is a
**JSON string**. The store keeps it as a literal, so a nested object does not work.

<!-- example: createBackend -->
```json
{
  "name": "Example store",
  "backendType": "oxigraphMemory",
  "oxigraphConfig": "{\"storeType\":\"ephemeral\",\"mode\":\"ephemeral\",\"sources\":[{\"dataGraphId\":\"{{dataGraphId}}\"}]}"
}
```

`sources[].dataGraphId` **follows** the current version of the graph. `dataGraphVersionId` pins one
version. See `OxigraphDataGraphSource` in `packages/api/src/persistence/schemas/BackendSchema.ts`.

## 4. Create a query, then a version of it

A `Query` is the named entity that a person searches for, and it can change. A `QueryVersion` is
one immutable SPARQL string under it. **The query string is on the version, never on the query.**

<!-- example: createQuery -->
```json
{
  "name": "People in a city",
  "isPartOf": ["{{libraryId}}"]
}
```

> **Tags are entity references.** `tags` on a query must name `Tag` entities that already exist
> *and belong to the same library*. The API refuses free text. It also refuses an IRI that names no
> entity (`Referenced tag … does not exist`), because an IRI alone does not create an entity. Create
> tags first with `POST /tags`, or leave the field out, as this walkthrough does.

<!-- example: createQueryVersion -->
```json
{
  "queryVersion": {
    "queryString": "PREFIX ex: <http://example.org/> SELECT ?name WHERE { VALUES ?city { UNDEF } ?person ex:city ?city ; ex:name ?name . } ORDER BY ?name LIMIT 0001",
    "comment": "Version 1 — people in a city, with a dynamic LIMIT slot"
  }
}
```

Three facts about this call. Client authors have lost time on each one:

1. **The route is `POST /queries/{{queryId}}/versions`**, and the body is a **wrapper**. The fields
   of the version go inside `queryVersion`. Other keys (`limitParameters`, `inputs`, `outputs`, …)
   go next to `queryVersion`, at the top level.
2. **The response is expanded, and the version id is at `response.queryVersion.id`.**
   `response.id` is a different value. Store the version id for step 5.
3. **`VALUES ?city { UNDEF }` is the parameter slot.** The API derives the inputs and outputs of the
   version from the query string. A declared `UNDEF` row makes a variable bindable.

### How a query declares a LIMIT slot

`LIMIT 0001` declares a parameter. It is not a limit of one. Write a parameterised LIMIT as
`LIMIT 000<name>`, where `<name>` is digits. `LIMIT 0001` declares a limit parameter **named
`"1"`**, and `limits` binds it by name at execution. A query with a plain `LIMIT 10` has no slot
and takes no `limits`. Use a plain LIMIT when the query author sets the maximum, and a slot when
the caller sets it.

## 5. Execute a *pinned* version

`targetId` names what to execute. With the **query** id, execution uses the current version of the
query. Use this to run the latest saved query. With the **version** id, the version is pinned. Use
the query-version IRI to run the same saved SPARQL after the query is edited.

A pin fixes the SPARQL text. It does not fix the data. The backend of this example follows the
current version of its data graph, so a new data-graph version can change the rows. For the
conditions under which a pinned run gives a repeatable response, see
[HTTP caching of pinned runs](../explanation/storage-and-caching.md#http-caching-of-pinned-runs).

<!-- example: executePinnedVersion -->
```json
{
  "targetId": "{{queryVersionId}}",
  "backendId": "{{backendId}}",
  "arguments": [
    {
      "head": { "vars": ["city"] },
      "results": {
        "bindings": [
          { "city": { "type": "literal", "value": "Perth" } }
        ]
      }
    }
  ],
  "limits": [{ "name": "1", "value": 10 }]
}
```

`200`, SPARQL JSON results: Alice and Cara.

**`limits` is an array of `{name, value}`.** The request schema refuses an object keyed by
parameter name:

<!-- example: executeBadLimits -->
```json
{
  "targetId": "{{queryVersionId}}",
  "backendId": "{{backendId}}",
  "limits": { "1": 10 }
}
```

`400`, `"limits" must be of type array`. `offsets` has the same form.

With a lower limit, the result has fewer rows:

<!-- example: executePinnedVersionLimitOne -->
```json
{
  "targetId": "{{queryVersionId}}",
  "backendId": "{{backendId}}",
  "arguments": [
    {
      "head": { "vars": ["city"] },
      "results": {
        "bindings": [
          { "city": { "type": "literal", "value": "Perth" } }
        ]
      }
    }
  ],
  "limits": [{ "name": "1", "value": 1 }]
}
```

`200`, one binding: Alice.

## 6. A pin keeps the old version after a new one is saved

Save a second version, here a different query. The `currentVersion` of the query moves to it.

<!-- example: createSecondQueryVersion -->
```json
{
  "queryVersion": {
    "queryString": "SELECT ?s WHERE { ?s ?p ?o } LIMIT 1",
    "comment": "Version 2 — everything, briefly"
  }
}
```

The two `targetId` values now give different results:

<!-- example: executeQueryFollowsCurrent -->
```json
{
  "targetId": "{{queryId}}",
  "backendId": "{{backendId}}"
}
```

`200`, one row from version 2. If you send `executePinnedVersion` again with no change, it still
returns Alice and Cara from version 1. The version is immutable, so its result changes only when
the data changes.

## 7. Create an ETL job, and get the file it writes

An ETL job version holds the extraction SQL, a CONSTRUCT template, and the backend that the
template runs against. The column mapping sets the term that each column of a row becomes: an IRI,
or a literal with a datatype or a language tag. The mapping has no other logic. Put each other
step in the SQL or in the template.

The SQL here reads a literal `VALUES` table and nothing outside the process. It therefore runs
under the default capability profile, with no file or network access. A real extraction reads
Parquet or CSV, which needs `ETL_DUCKDB_ALLOW_FILESYSTEM=true`. With file access, DuckDB SQL can
read any file on the host. Turn it on only after a decision, and limit what the process can reach.
XML needs the `webbed` community extension. The published image can install it, because the image
is built on Debian. The extension is not published for Alpine (musl).

<!-- example: createEtlJob -->
```json
{
  "name": "People to RDF",
  "libraryId": "{{libraryId}}"
}
```

<!-- example: createEtlJobVersion -->
```json
{
  "sql": "SELECT * FROM (VALUES ('alice','Alice','Perth'),('bob','Bob','Darwin'),('cara','Cara','Perth'),('dan','Dan','Hobart'),('eve','Eve','Darwin'),('fred','Fred','Perth'),('gus','Gus','Hobart'),('hana','Hana','Darwin')) AS t(slug, name, city)",
  "sparqlTemplate": "PREFIX ex: <http://example.org/> CONSTRUCT { ?person a ex:Person ; ex:name ?name ; ex:city ?city } WHERE { VALUES (?slug ?name ?city) { (UNDEF UNDEF UNDEF) } BIND(IRI(CONCAT(STR(ex:), \"person/\", ENCODE_FOR_URI(?slug))) AS ?person) }",
  "backendId": "{{backendId}}",
  "chunkSize": 3
}
```

The `VALUES (?slug ?name ?city) { (UNDEF UNDEF UNDEF) }` of the template is the slot that the rows
of each chunk are bound into. sqlib runs one CONSTRUCT for each chunk. The `BIND` makes the IRI of
each person from its slug.

<!-- example: createColumnMapping -->
```json
{
  "name": "People columns",
  "columns": [
    {
      "columnName": "slug",
      "termType": "literal",
      "datatypeIri": "http://www.w3.org/2001/XMLSchema#string"
    },
    {
      "columnName": "name",
      "termType": "literal",
      "datatypeIri": "http://www.w3.org/2001/XMLSchema#string"
    },
    {
      "columnName": "city",
      "termType": "literal",
      "datatypeIri": "http://www.w3.org/2001/XMLSchema#string"
    }
  ]
}
```

Each column binds the variable of its own name, and its value is used as it is. A NULL leaves the
variable unbound. To rename a column, use an alias in the SQL. To drop rows, use `WHERE` in the
SQL. `POST /etl-jobs/versions/{{etlJobVersionId}}/column-mappings` returns the mapping and makes it
the current mapping of the version.

Then run it:

<!-- example: executeEtlJob -->
```json
{
  "chunkSize": 3
}
```

`200`:

```json
{
  "executionId": "…",
  "status": "completed",
  "outputFormat": "application/n-quads",
  "outputLocation": "/app/packages/api/storage/etl-output/….nq",
  "totalChunks": 3,
  "completedChunks": 3,
  "totalRows": 8
}
```

Eight rows in three chunks. Chunks are by row count, so the last chunk has the remaining rows.
**The response does not contain the RDF.** sqlib writes it to `outputLocation`, one chunk at a time,
because a large source makes more RDF than a response can carry. Download it separately:

```bash
curl -sS "$SQLIB/etl-jobs/executions/{{executionId}}/output"
```

`200 application/n-quads`, 24 triples: three for each person, as the CONSTRUCT declares.

```
<http://example.org/person/alice> <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <http://example.org/Person> .
<http://example.org/person/alice> <http://example.org/name> "Alice" .
<http://example.org/person/alice> <http://example.org/city> "Perth" .
…
```

A run that fails leaves no file, and `GET …/output` returns 404 for it.
`GET /etl-jobs/executions/{{executionId}}` returns the execution record: the status, the counts, and
the location of the output.

---

## How this page is tested

Each request body on this page is a body that an executable test sends. The test
(`packages/api/test/integration/rest-example-walkthrough.test.ts`) reads **this file**, takes the
JSON blocks by the `<!-- example: name -->` marker above each one, and posts them to an API
instance built by `configureApp`. This is the same server that `packages/api/src/index.ts` starts,
with its routes, its validation and an in-process store. The test puts in the real value of each
`{{likeThis}}` id. If an example here stops matching what the API accepts, the test fails.

The test injects each body into the server directly. It does not run the `curl` commands, so it
does not check the address or the file names in them.

## Related

- [Connecting an MCP client](mcp-clients.md): the query and version model, for an agent.
- [Configuration reference](../reference/configuration.md): each environment variable that this
  page sets, with its default.
- [ETL](etl.md): what ETL gives a caller, who can submit SQL, and where output goes.
- `packages/api/test/integration/rest-example-walkthrough.test.ts`: the test that runs this page.
