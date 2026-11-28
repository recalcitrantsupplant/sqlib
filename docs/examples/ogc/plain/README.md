# Plain starter set (`values` mode)

Runs on any SPARQL backend, Oxigraph included. An OGC service runs these
queries, each pinned at a version. The reserved variable names give each
variable its role.

| File | Service query | What it is |
| --- | --- | --- |
| `collections.rq` | collections and collection | One row per collection. `VALUES ?collectionId` makes it the collection query too |
| `buildings.rq` | items | One page of features. Each OGC parameter fills a `VALUES` clause. `LIMIT 0001` and `OFFSET 0002` page it |
| `building.rq` | item | One feature, by `?featureId` |
| `queryables.rq` | queryables | The type and title of the `name` queryable |
| `buildings.ttl` | | Five buildings to load into a store |

See [guides/publishing-ogc-collections.md](../../../guides/publishing-ogc-collections.md).
