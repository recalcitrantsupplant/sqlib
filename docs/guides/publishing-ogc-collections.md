# Publishing an OGC API Features service

This guide serves five buildings as an OGC API Features service at
`/ogc/survey`, and reads one of them back by name. Map clients such as QGIS,
and OGC tools such as OWSLib, can then read the buildings as GeoJSON features,
with paging, `bbox`, `datetime` and attribute filters.

An OGC service is an item of a library, listed under OGC in the web app. It
stores a path, a backend, and one pinned query version for each of its slots.
The collections query returns the collections that the service exposes, so a
new collection in the data is served with no edit and no restart.

| Slot | Required | Answers |
| --- | --- | --- |
| collections | yes | `/collections` |
| collection | yes | `/collections/{collectionId}` |
| items | yes | `/collections/{collectionId}/items` |
| item | yes | `/collections/{collectionId}/items/{featureId}` |
| queryables | no | `/collections/{collectionId}/queryables` |

One query version can fill both collection slots: a collections query that
also declares `VALUES ?collectionId { UNDEF }` is the collection query too.

The [OGC API Features reference](../reference/ogc-api-features.md) gives every
route, reserved variable name and request parameter. The design and the
reasons for it are in [proposals/ogc-services.md](../proposals/ogc-services.md).

## 1. Set the deployment

The API and the web build read separate environments
([feature flags](../reference/feature-flags.md)):

| Process | Setting | Effect |
| --- | --- | --- |
| API | `FEATURE_OGC=true` | Registers the `/ogc-services` routes that store services, and the `/ogc/{path}` routes that serve them. `FEATURE_QUERIES` must also be on, as it is by default |
| API | `MCP_CATALOGUE=both` | Serves the management routes and the public routes on one server. This is the default |
| Web build | `NUXT_PUBLIC_FEATURE_OGC=true` | Shows the OGC section, for authors who make services in the web app. The build reads `FEATURE_OGC` when this is unset |

`just` and the server image turn on every feature flag, so this guide needs no
setting with either of them.

In `MCP_CATALOGUE=published` mode the `/ogc/{path}` routes still answer, and
the `/ogc-services` routes answer `404`. Make the services on an authoring
server, and serve the same store in `published` mode.

### The URLs in each document

Each document has absolute links. QGIS follows them after it opens the service,
so they must resolve for the client. The server makes the start of each link in
this order:

1. `SQLIB_OGC_BASE_URL`, such as `https://maps.example.org`, when it is set.
2. Else `SQLIB_PUBLIC_ORIGIN`, followed by `APP_PUBLIC_BASE_PATH`.
3. Else the scheme and host of the request, followed by
   `APP_PUBLIC_BASE_PATH`.

The server reads the scheme and host of the request from `X-Forwarded-Proto`
and `X-Forwarded-Host` only when `SQLIB_TRUST_PROXY` trusts the proxy. Behind a
proxy, set `SQLIB_PUBLIC_ORIGIN`, or set `SQLIB_TRUST_PROXY`
([configuration](../reference/configuration.md)).

## 2. Make the service from the Buildings starter

The plain starter set, [`docs/examples/ogc/plain`](../examples/ogc/plain),
runs on any SPARQL backend, Oxigraph included:

| File | What it is |
| --- | --- |
| [`buildings.ttl`](../examples/ogc/plain/buildings.ttl) | Five buildings, the fixture |
| [`collections.rq`](../examples/ogc/plain/collections.rq) | The collections query, and the collection query too |
| [`buildings.rq`](../examples/ogc/plain/buildings.rq) | The items query, with a `name` queryable |
| [`building.rq`](../examples/ogc/plain/building.rq) | The item query |
| [`queryables.rq`](../examples/ogc/plain/queryables.rq) | The queryables query |

The commands below load the buildings into a data graph, and make an
in-process Oxigraph backend that reads it. They save the four queries, pin one
version of each in a service at the path `survey`, and read one building back.
They need `curl` and `jq`. Run them in `docs/examples/ogc/plain`, with `SQLIB`
set to the API address ([REST walkthrough](rest-api-walkthrough.md#start-a-server-and-set-its-address)):

```bash
export SQLIB=http://localhost:3005
post() { curl -sS -f -X POST "$SQLIB$1" -H 'Content-Type: application/json' -d "$2"; }

LIBRARY=$(post /libraries '{"name": "Survey"}' | jq -r .id)

GRAPH=$(post /data-graphs "$(jq -n --arg lib "$LIBRARY" '{name: "Buildings", isPartOf: [$lib]}')" | jq -r .id)
post "/data-graphs/$GRAPH/versions" \
  "$(jq -Rs '{contentString: ., contentFormat: "text/turtle"}' buildings.ttl)" > /dev/null

BACKEND=$(post /backends "$(jq -n --arg g "$GRAPH" '{
  name: "Survey store", backendType: "oxigraphMemory",
  oxigraphConfig: ({storeType: "ephemeral", mode: "ephemeral", sources: [{dataGraphId: $g}]} | tojson)}')" | jq -r .id)

pin() {
  local query
  query=$(post /queries "$(jq -n --arg lib "$LIBRARY" --arg name "$1" '{name: $name, isPartOf: [$lib]}')" | jq -r .id)
  post "/queries/$query/versions" "$(jq -Rs '{queryVersion: {queryString: .}}' "$2")" | jq -r .queryVersion.id
}
COLLECTIONS=$(pin "Buildings collections" collections.rq)
ITEMS=$(pin "Buildings items" buildings.rq)
ITEM=$(pin "Building" building.rq)
QUERYABLES=$(pin "Buildings queryables" queryables.rq)

SERVICE=$(post /ogc-services "$(jq -n --arg lib "$LIBRARY" '{name: "Survey", path: "survey", isPartOf: [$lib]}')" | jq -r .id)
post "/ogc-services/$SERVICE/versions" "$(jq -n \
  --arg c "$COLLECTIONS" --arg i "$ITEMS" --arg f "$ITEM" --arg q "$QUERYABLES" --arg b "$BACKEND" \
  '{collectionsQuery: $c, collectionQuery: $c, itemsQuery: $i, itemQuery: $f, queryablesQuery: $q, backend: $b}')" > /dev/null

curl -sS "$SQLIB/ogc/survey/collections/buildings/items?name=Perth%20Hall" | jq '.features[] | {id, name: .properties.name, self: (.links[] | select(.rel == "self") | .href)}'
```

The last command prints one feature:

```json
{
  "id": "perth-hall",
  "name": "Perth Hall",
  "self": "http://localhost:3005/ogc/survey/collections/buildings/items/perth-hall"
}
```

To make the service in the web app instead, open OGC and create a service. Set
its path and backend, and choose a query for each slot. Each slot shows the
roles that its query's reserved names give, as chips. A role that the route
needs and the query lacks shows in red.

Only an administrator can create, change or delete a service. The reference
lists [the checks on a save](../reference/ogc-api-features.md#saving-a-service-version).

## 3. Feature ids and item URLs

The items query of the starter uses `?feature`, the building IRI, inside the
query. It returns only `?featureId`, so `perth-hall` is both the GeoJSON `id`
and the last segment of the item URL.

A query that also returns `?feature` makes the IRI the GeoJSON `id`. A JSON-LD
processor reads that `id` as the subject of the feature. The `self` link still
ends in `?featureId`. Tell clients to follow the `self` link. A client that
makes `items/{id}` from the IRI gets `404`, and for this reason the OGC CITE
suite fails its feature check on such a service.

## 4. Change and serve the service

The server serves a saved version at the next OGC request, with no restart.
It serves the service's current version. Services have no environments.

Each request runs the pinned versions through `POST /execute`, with the
`Authorization` header of the caller. The grants and graph policies of the
caller apply, so a service can show each caller only their own features.

A backend deleted after the save stops the service. Its routes then answer
`503`, and its `problems` (on `GET /ogc-services/{id}` and on the service
screen) say why.

Some rules can only be checked with data:

- Two collections with one `?collectionId` get `500` on `/collections`.
- Two rows with one `?featureId` on one page get `500`.

## 5. Add the service to QGIS

1. Open **Layer › Add Layer › Add WFS / OGC API Features Layer**.
2. Select **New**, and set the URL to `https://<host>/ogc/<path>`.
3. When the server needs a sign-in, add a **Basic** or **API header**
   configuration with the `Authorization` header.
4. Select **Connect**, then the collection, then **Add**.

## Browser clients

Map libraries call the routes from another origin. Add the origin of the map
to the CORS configuration of the server.

`demo/ogc-map` is a static map page. It is a client, and it reads any OGC API
Features service, built on MapLibre and `@camptocamp/ogc-client`. Open it with
`?url=<landing page>`. The browser-only Rail demo serves it at `map/`, and the
service screen links to it with **Open map**. The service itself is the
`/ogc/{path}` routes of the API.

## What has been tested

| Claim | Evidence |
| --- | --- |
| Part 1 (Core, GeoJSON, OpenAPI 3.0) | CI runs the OGC CITE suite `ets-ogcapi-features10` against the plain starter set: the `ogc-cite` job in `.github/workflows/ci.yml`, and `scripts/ci/ogc-cite.sh` |
| Part 3 and CQL2-JSON (`cql2` mode) | Route tests against a stand-in index: `packages/api/test/server/ogcRoutes.cql2.test.ts`. There is no CITE suite for Part 3 yet |
| The Jena starter set | Not run against Fuseki since services changed to five queries ([`docs/examples/ogc/jena`](../examples/ogc/jena)) |
| JSON-LD | `packages/api/test/integration/ogc-features.test.ts` checks the `Link` header, the media type and the structure of the context. No test expands a response with a JSON-LD processor, so the RDF it gives is not verified |
| QGIS | The steps above. No test runs QGIS |
