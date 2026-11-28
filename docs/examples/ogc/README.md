# OGC API Features starter sets

Two sets of service queries over the same buildings, one for each mode. See
[guides/publishing-ogc-collections.md](../../guides/publishing-ogc-collections.md).

| Folder | Mode | Runs on |
| --- | --- | --- |
| [`plain`](plain) | `values` | any SPARQL backend, Oxigraph included |
| [`jena`](jena) | `cql2` | Jena Fuseki with the Kurrawong Lucene index |

An OGC service version pins one version of each query: collections,
collection, items, item and, optionally, queryables. `plain/buildings.ttl` is
five buildings to load into a store. CI serves the plain set to the OGC CITE
suite (`scripts/ci/ogc-cite.sh`).
