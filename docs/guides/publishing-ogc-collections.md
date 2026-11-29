# Publishing queries as an OGC API Features service

sqlib can serve stored SELECT queries as an OGC API Features service. Map
clients such as QGIS, and OGC tools such as OWSLib, then read GeoJSON
features, with paging, `bbox`, `datetime` and attribute filters.

The design and the reasons for it are in
[proposals/ogc-services.md](../proposals/ogc-services.md). Two starter sets
are in [`docs/examples/ogc`](../examples/ogc).

## What you get

An OGC service is an item of a library, listed under OGC in the web app. A
library can have any number of services. Each service has a path of one to
three segments, and is served at `/ogc/{path}`:

| Route | Answers | Query |
| --- | --- | --- |
| `/ogc/{path}/` | the landing page | none |
| `/ogc/{path}/conformance` | the conformance classes | none |
| `/ogc/{path}/api` | an OpenAPI 3.0.3 document | none |
| `/ogc/{path}/context.jsonld` | the JSON-LD context. See [JSON-LD](#json-ld) | none |
| `/ogc/{path}/collections` | every collection | collections |
| `/ogc/{path}/collections/{collectionId}` | one collection | collection |
| `/ogc/{path}/collections/{collectionId}/items` | a page of features, as GeoJSON | items |
| `/ogc/{path}/collections/{collectionId}/items/{featureId}` | one feature | item |
| `/ogc/{path}/collections/{collectionId}/queryables` | the filterable properties, as JSON Schema | queryables |

A service is five queries and a backend. Each query version is pinned by the
service version. The queryables query is optional. One query can fill two
slots: a collections query that also declares `VALUES ?collectionId { UNDEF }`
is the collection query too.

The collections come from the data. A new collection that the collections
query returns is served with no edit and no restart.

The service declares OGC API Features Part 1 (Core, GeoJSON, OpenAPI 3.0).
When its items query is in `cql2` mode, it also declares Part 3 and CQL2-JSON.

## 1. Turn the routes on

Set `FEATURE_OGC=true`. It turns on the OGC section of the web app and the
`/ogc-services` routes that store services. The server serves the `/ogc/`
routes only when `MCP_CATALOGUE` is also `both` (the default) or `published`.

Links in each document are absolute. They start with
`SQLIB_OGC_BASE_URL` when it is set, for example `https://maps.example.org`.
If it is not set, they start with the scheme and host of the request, and
`APP_PUBLIC_BASE_PATH`. Set `SQLIB_OGC_BASE_URL` behind a proxy that does not
send `X-Forwarded-*` headers.

## 2. Write the queries

Reserved variable names give each variable its role. The service stores no
other mapping. A name that a query does not use is a feature that the
service does not offer: an items query without `?minx` has no `bbox` filter.

### Collections and collection

| Name | Where | Role |
| --- | --- | --- |
| `?collectionId` | output. In the collection query, also alone in a `VALUES` clause | The id in URLs |
| `?title`, `?description` | output | Shown to clients |
| `?minx ?miny ?maxx ?maxy` | output, all four or none | The spatial extent, in CRS84 |
| `?datetimeStart ?datetimeEnd` | output | The temporal extent |

### Items and item

| Name | Where | Role |
| --- | --- | --- |
| `?collectionId` | alone in a `VALUES` clause | The collection of the request |
| `?featureId` | output. In the item query, also alone in a `VALUES` clause | The feature id in URLs, as a string |
| `?feature` | output | The feature IRI. When the query returns it, it is the feature's `id`. A client that fetches `items/{id}` with that IRI then gets 404, so the OGC test suite fails its feature check |
| `?geometry` | output | A `geo:wktLiteral` or `geo:geoJSONLiteral`. Without it, features have `"geometry": null` |
| `?minx ?miny ?maxx ?maxy` | one `VALUES` clause | `bbox`, in CRS84 |
| `?datetimeStart ?datetimeEnd` | one `VALUES` clause | `datetime`. Either can be unbound |
| `?skipGeometry` | alone in a `VALUES` clause | `true` when the client sends `skipGeometry=true` |
| `LIMIT 0001`, `OFFSET 0002` | the query's only `LIMIT` and `OFFSET` parameters | The page. The server asks for one more row, to know whether there is a next page |
| `?numberMatched` | output | The total, from the first row |
| `?filter`, `?cursor` | alone in a `VALUES` clause | `cql2` mode. See [The cql2 mode](#the-cql2-mode) |
| `?nextCursor` | output | `cql2` mode: the cursor of the next page |

Every other `VALUES` variable of the items query that is alone in its clause
is a queryable, named by the variable. Every other output column is a feature
property. The item query takes no queryables, no `bbox` and no paging.

### Queryables

| Name | Where | Role |
| --- | --- | --- |
| `?collectionId` | alone in a `VALUES` clause, optional | The collection of the request |
| `?property` | output | The queryable's name, the same as its variable in the items query |
| `?type` | output | `string`, `number`, `integer`, `boolean`, `date`, `date-time` or `uri`. `string` when unbound |
| `?title` | output | Shown to clients |
| `?value` | output | One value. The values of a property make its `enum` |

A property with no `?value` rows gets no `enum`, so a client can filter on any
value. A queryable of the items query that the queryables query does not list
is a `string` with no `enum`. When the queryables query declares
`?collectionId`, a collection advertises only the queryables that the query
lists for it.

The Rail demo's queries are an example over two collections, Lines and
Stations: `demo/libraries/rail/queries/ogc-*.rq`.

## 3. Create the service

In the web app, open OGC and create a service. Set its path and backend, and
choose a query for each of the five slots. Each slot shows the roles that its
query's reserved names give, as chips. A role that the route needs and the
query lacks shows in red.

Or send:

```json
POST /ogc-services
{ "name": "Survey", "description": "Survey data.", "path": "survey", "isPartOf": ["<library id>"] }

POST /ogc-services/{id}/versions
{
  "collectionsQuery": "<query version id>",
  "collectionQuery": "<query version id>",
  "itemsQuery": "<query version id>",
  "itemQuery": "<query version id>",
  "queryablesQuery": "<query version id>",
  "backend": "<backend id>",
  "pageSize": 10,
  "pageSizeMax": 1000
}
```

Only an administrator can create, change or delete a service.

A path is one to three segments of lower-case letters, digits and `-`. No
segment can be `collections`, `conformance`, `api`, `queryables` or `items`.
Two services cannot have the same path: the second gets `409`. When
`/ogc/rail` and `/ogc/rail/2026` both exist, a request goes to the longest
path that it starts with.

`pageSize` is 10 and `pageSizeMax` is 1000 when the body leaves them out. The
largest `pageSizeMax` is 10000.

The save gets `400`, with each problem, when:

- a pinned version is not a SELECT, or is gone;
- a query breaks a rule of its slot, such as an items query without
  `?featureId` in its outputs, or `?minx` outside the `bbox` clause;
- the collection query or the item query does not declare its id in a
  `VALUES` clause;
- a slot that the server fills has `whenEmpty` set to `require` or
  `propagateEmpty`;
- the backend is gone;
- a JSON-LD term names a column that is not a feature property.

## 4. Read the service

The server serves a saved version at the next OGC request, with no restart.
It serves the service's current version. Services have no environments.

A backend deleted after the save stops the service. Its routes then answer
`503`, and its `problems` (on `GET /ogc-services/{id}` and on the service
screen) say why.

Some rules can only be checked with data:

- Two collections with one `?collectionId` get `500` on `/collections`.
- Two rows with one `?featureId` on one page get `500`.

## The items route

`GET /ogc/{path}/collections/{collectionId}/items` takes these parameters:

| Parameter | Effect |
| --- | --- |
| `limit` | The page size. A value above `pageSizeMax` gives `pageSizeMax` |
| `offset` | The first row. The `next` and `prev` links carry it |
| `cursor` | `cql2` mode: the cursor. The `next` link carries it |
| `bbox` | `minx,miny,maxx,maxy` in CRS84 |
| `datetime` | An instant, or `start/end`. Either end can be `..` |
| `skipGeometry` | `true` returns each feature with `"geometry": null` |
| a queryable | One value, parsed by the `type` of the queryable |
| `filter`, `filter-lang` | `values` mode: see [Filters on several values](#filters-on-several-values). `cql2` mode: any CQL2-JSON, and also `filter-crs` |
| `f` | `geojson` or `json` |

Any other parameter gets `400`, with the name of the parameter.

A 3D `bbox` (six numbers) filters on its 2D footprint. A `bbox` with
`minx > maxx` crosses the antimeridian. sqlib sends it as two rows of the bbox
`VALUES` clause, the east part and the west part. A feature that both parts
match is returned once. The `LIMIT` of the query counts such a feature twice,
so that page can have one feature fewer.

The server reads the collection row beside the features, so an unknown
`collectionId` gets `404`.

Each call runs the pinned versions through `POST /execute`, with the
`Authorization` header of the caller. The grants, graph policies and caller
slots (`?authUser`, `?authGroup`) of the caller all apply. A service can
therefore show each caller only their own collections and features.

## Filters on several values

A queryable's `VALUES` clause takes several rows: a feature matches any of
them. Two queryables must both match. A client sends several values as a
CQL2-JSON `filter`, an `and` of `=` and `in` comparisons:

```json
{ "op": "and", "args": [
  { "op": "in", "args": [{ "property": "zone" }, [1, 3]] },
  { "op": "=", "args": [{ "property": "stepFree" }, false] }
] }
```

Any other operator gets `400`. A queryable sent both as a parameter and in
the filter keeps the values that both allow. When none remain, the page is
empty and no query runs.

## The queryables route

The queryables route answers JSON Schema, with `enum` for a queryable whose
`?value` rows give a discrete set. A `uri` queryable is
`{ "type": "string", "format": "uri" }` (OGC 19-079r2, Recommendation 1 C).

The server reads the queryables query once for each service version and
collection, as the first caller who needs it, and keeps the result until the
next write to the store. A failed read is not kept.

## Showing the SPARQL

Set `SQLIB_OGC_SPARQL=true` to give each collection a `sparql` route. It takes
the parameters of `items` and answers with the SPARQL text that `items` runs
for them, as `application/sparql-query`. The collection links to it with
`rel=describedby`. The demo map page shows this text in its Query tab.

`/ogc/{path}/collections/{collectionId}/sparql/template` answers with the
items query as stored, with its parameters unfilled. It is read as the
caller, so a caller who may not read the query gets `403`.

Anyone who can read the collection can then read the SPARQL that `items`
runs. The setting is off by default for this reason.

## The cql2 mode

An items query that declares `VALUES ?filter { UNDEF }` is in `cql2` mode.
The server sends the request's `filter`, its `bbox` and its queryable
parameters to the query as one CQL2-JSON document in `?filter`:

- `bbox` becomes `s_intersects` on the property `geometry`;
- each queryable parameter becomes an `=` clause;
- the clauses are joined with `and`.

The query passes `?filter` to a search index, such as the Kurrawong Lucene
index on Jena (`luc:query`). `?cursor` takes the `cursor` parameter, and
`?nextCursor` gives the `next` link.

The server does not map a queryable name to an index field. The index gets
the property names that the client sent. The Jena starter set
(`docs/examples/ogc/jena`) has not been run against Fuseki since services
changed to five queries.

## Adding the service to QGIS

1. Open **Layer › Add Layer › Add WFS / OGC API Features Layer**.
2. Select **New**, and set the URL to `https://<host>/ogc/<path>`.
3. When the server needs a sign-in, add a **Basic** or **API header**
   configuration with the `Authorization` header.
4. Select **Connect**, then the collection, then **Add**.

## Browser clients

Map libraries call the routes from another origin. Add the origin of the map
to the CORS configuration of the server.

`demo/ogc-map` is a map page for any OGC API Features service, built on
MapLibre and `@camptocamp/ogc-client`. Open it with `?url=<landing page>`. The
browser-only Rail demo serves it at `map/`, and the service screen links to it
with **Open map**.

## Conformance tests

CI runs the OGC CITE suite for Part 1 (`ets-ogcapi-features10`) against the
plain starter set. See `scripts/ci/ogc-cite.sh`. There is no CITE suite for
Part 3 yet. The `cql2` mode is therefore tested only against a stand-in index
(`packages/api/test/server/ogcRoutes.cql2.test.ts`).

## JSON-LD

A service version can carry JSON-LD terms for the feature properties, in
`jsonLdContext`. Each term names the IRI of the predicate a property came
from, and how its value is read:

```json
"jsonLdContext": {
  "name":   { "@id": "https://example.org/ns#name" },
  "height": { "@id": "https://example.org/ns#height", "@type": "http://www.w3.org/2001/XMLSchema#integer" },
  "owner":  { "@id": "https://example.org/ns#owner", "@type": "@id" }
}
```

| Key | Meaning |
| --- | --- |
| `@id` | The predicate IRI. Required |
| `@type` | `@id` for a property whose values are IRIs, or a datatype IRI |
| `@language` | A language tag for a string property |

A key must be a feature property of the items or item query. No other
JSON-LD keyword is allowed.

With terms, each collection document links `/ogc/{path}/context.jsonld` with
`rel=http://www.w3.org/ns/json-ld#context`, and each `items` and item
response sends:

```
Link: <…/context.jsonld>; rel="http://www.w3.org/ns/json-ld#context"; type="application/ld+json"
```

A JSON-LD 1.1 processor that fetches the GeoJSON follows the header (JSON-LD
1.1, section 6.1) and reads the page as RDF. A GeoJSON client reads the same
body and ignores the header. The context is GeoJSON-LD's
(https://geojson.org/geojson-ld/), with these additions:

- `id` is `@id`. Return `?feature` from the items and item queries, so that
  each feature's `id` is its IRI;
- `properties` is `@nest`, so each property is a property of the feature;
- `geometry` is a JSON literal (`rdf:JSON`);
- `links`, `timeStamp`, `numberMatched` and `numberReturned` are left out.

A property typed `xsd:decimal` or `xsd:float` is written as its lexical form,
as a string, so that the processor reads the value exactly.

Limits:

- A term applies to every value of its property. A property whose values are
  IRIs on some features and literals on others is read with the term's type.
- A term has one `@language`.
- A value built with `GROUP_CONCAT` is one string.
- I have not tested the context with a JSON-LD processor.
