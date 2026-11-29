# Jena starter set (`cql2` mode)

Runs on Jena Fuseki with the Kurrawong Lucene index. The items query
declares `?filter`, so the service is in `cql2` mode: the server sends the
request's filter, `bbox` and queryables to the query as one CQL2-JSON
document.

| File | Service query | What it is |
| --- | --- | --- |
| `buildings.rq` | items | A wrapper around `luc:query`, with properties from `luc:fields` |
| `building.rq` | item | One feature, by `?featureId`, from the graph |
| `queryables.rq` | queryables | The types and titles of `name` and `buildingHeight` |

Use the collections query of the plain set for the collections and
collection queries.

Store `name` and `buildingHeight` on the indexed shape (`idx:stored true`),
so that `luc:fields` can read them.

The server does not map a queryable name to an index field IRI. The filter
reaches `luc:query` with the names the client sent. I have not run this set
against Fuseki since the services changed to five queries.

See
[guides/publishing-ogc-collections.md](../../../guides/publishing-ogc-collections.md).
