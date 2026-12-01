# OGC API Features reference

This page gives the routes, the reserved variable names and the request
parameters of an OGC service. [Publishing an OGC API Features
service](../guides/publishing-ogc-collections.md) tells you how to make and
read one.

## Routes

Each service is served at `/ogc/{path}`:

| Route | Answers | Query |
| --- | --- | --- |
| `/ogc/{path}/` | the landing page | none |
| `/ogc/{path}/conformance` | the conformance classes | none |
| `/ogc/{path}/api` | an OpenAPI 3.0.3 document | none |
| `/ogc/{path}/context.jsonld` | the JSON-LD context. See [JSON-LD](#json-ld-terms) | none |
| `/ogc/{path}/collections` | every collection | collections |
| `/ogc/{path}/collections/{collectionId}` | one collection | collection |
| `/ogc/{path}/collections/{collectionId}/items` | a page of features, as GeoJSON | items |
| `/ogc/{path}/collections/{collectionId}/items/{featureId}` | one feature | item |
| `/ogc/{path}/collections/{collectionId}/queryables` | the filterable properties, as JSON Schema | queryables |

The routes of a service need `FEATURE_OGC=true` and `FEATURE_QUERIES=true`,
and `MCP_CATALOGUE` set to `both` (the default) or `published`. The
`/ogc-services` routes, which store services, need `FEATURE_OGC=true`. In
`published` mode they answer `404`, as every authoring route does.

## Reserved variable names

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
| `?featureId` | output. In the item query, also alone in a `VALUES` clause | The path segment of the item URL, as a string. The `self` link of each feature uses it. It is also the GeoJSON `id` when the query does not return `?feature` |
| `?feature` | output | The feature IRI. When the query returns it, it is the GeoJSON `id` of the feature, and the `self` link still uses `?featureId`. A client that makes `items/{id}` from that IRI gets `404`, so the OGC CITE suite fails its feature check. Clients must follow the `self` link |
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

## Saving a service version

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

## JSON-LD terms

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
  each feature's `id` is its IRI. The OGC CITE suite then fails its feature
  check: see `?feature` in [the items table](#items-and-item);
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
- No test expands a response with a JSON-LD processor.
  `packages/api/test/integration/ogc-features.test.ts` checks the `Link`
  header, the media type and the structure of the context. The RDF that a
  processor reads from a response is not verified.
