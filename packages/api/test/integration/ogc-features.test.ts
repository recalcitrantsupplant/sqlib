/**
 * OGC API Features, against a real API instance
 * (`docs/proposals/ogc-api-features.md`).
 *
 * The first instance is the author's: it saves the four queries, and an OGC
 * service (`docs/proposals/ogc-services.md`) whose version is checked against
 * them, and serves the service without a restart. A second instance, started
 * after, serves the same service from the store.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

type Json = ReturnType<typeof JSON.parse>;

const COLLECTIONS = `SELECT ?collectionId ?title ?minx ?miny ?maxx ?maxy WHERE {
  VALUES ?collectionId { UNDEF }
  VALUES (?collectionId ?title) { ("buildings" "Buildings") }
  BIND(115 AS ?minx) BIND(-35 AS ?miny) BIND(154 AS ?maxx) BIND(-12 AS ?maxy)
}`;

const ITEMS = `PREFIX geo: <http://www.opengis.net/ont/geosparql#>
PREFIX ex:  <https://example.org/ns#>
SELECT ?featureId ?feature ?geometry ?name ?height WHERE {
  VALUES ?collectionId { UNDEF }
  VALUES (?minx ?miny ?maxx ?maxy) { (UNDEF UNDEF UNDEF UNDEF) }
  VALUES (?datetimeStart ?datetimeEnd) { (UNDEF UNDEF) }
  VALUES ?name { UNDEF }
  VALUES ?skipGeometry { UNDEF }
  FILTER(!BOUND(?collectionId) || ?collectionId = "buildings")
  ?feature a ex:Building ;
           ex:name ?name ;
           ex:minLon ?x0 ; ex:minLat ?y0 ; ex:maxLon ?x1 ; ex:maxLat ?y1 .
  BIND(STRAFTER(STR(?feature), "https://example.org/building/") AS ?featureId)
  OPTIONAL {
    ?feature geo:hasGeometry/geo:asWKT ?geometry .
    FILTER(!BOUND(?skipGeometry) || !?skipGeometry)
  }
  OPTIONAL { ?feature ex:height ?height }
  OPTIONAL { ?feature ex:surveyed ?when }
  FILTER(!BOUND(?minx) || (?x1 >= ?minx && ?x0 <= ?maxx && ?y1 >= ?miny && ?y0 <= ?maxy))
  FILTER(!BOUND(?datetimeStart) || (BOUND(?when) && ?when >= ?datetimeStart))
  FILTER(!BOUND(?datetimeEnd)   || (BOUND(?when) && ?when <= ?datetimeEnd))
}
ORDER BY ?feature
LIMIT 0001
OFFSET 0002`;

const ITEM = `PREFIX geo: <http://www.opengis.net/ont/geosparql#>
PREFIX ex:  <https://example.org/ns#>
SELECT ?featureId ?feature ?geometry ?name ?height WHERE {
  VALUES ?collectionId { UNDEF }
  VALUES ?featureId { UNDEF }
  FILTER(?collectionId = "buildings")
  BIND(IRI(CONCAT("https://example.org/building/", ?featureId)) AS ?feature)
  ?feature a ex:Building ; ex:name ?name .
  OPTIONAL { ?feature geo:hasGeometry/geo:asWKT ?geometry }
  OPTIONAL { ?feature ex:height ?height }
}`;

const QUERYABLES = `SELECT ?property ?type ?title WHERE {
  BIND("name" AS ?property) BIND("string" AS ?type) BIND("Name" AS ?title)
}`;

/** Three buildings, in Perth, Darwin and Sydney; the Darwin one surveyed in 2025. */
function building(id: string, name: string, lon: number, lat: number, extra = ''): string {
  return `<https://example.org/building/${id}> a ex:Building ; ex:name "${name}" ;
  ex:minLon ${lon - 0.01} ; ex:minLat ${lat - 0.01} ; ex:maxLon ${lon + 0.01} ; ex:maxLat ${lat + 0.01} ;
  geo:hasGeometry [ geo:asWKT "POINT(${lon} ${lat})"^^geo:wktLiteral ] ${extra} .`;
}
const DATA = `@prefix ex: <https://example.org/ns#> . @prefix geo: <http://www.opengis.net/ont/geosparql#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
${building('a1', 'Perth Hall', 115.86, -31.95, '; ex:height 12')}
${building('b2', 'Darwin Depot', 130.84, -12.46, '; ex:surveyed "2025-03-01T00:00:00Z"^^xsd:dateTime')}
${building('c3', 'Sydney Store', 151.21, -33.87)}`;

describe('OGC API Features, against a real API instance', () => {
  let author: FastifyInstance;
  let server: FastifyInstance;
  const teardowns: Array<() => Promise<void>> = [];
  let outputDir: string;
  const ids: Record<string, string> = {};

  const previousEnv: Record<string, string | undefined> = {};
  const setEnv = (key: string, value: string | undefined) => {
    if (!(key in previousEnv)) previousEnv[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };

  async function startServer(): Promise<FastifyInstance> {
    const { configureApp } = await import('../../src/index.js');
    const app = Fastify({ logger: false });
    const { teardown } = await configureApp(app as never, { enableCacheMonitoring: false, registerSwagger: false });
    teardowns.push(teardowns.length === 0 ? teardown : () => app.close());
    await app.ready();
    return app;
  }

  const send = async (app: FastifyInstance, method: 'GET' | 'POST', url: string, payload?: object) => {
    const response = await app.inject({ method, url, ...(payload ? { payload } : {}) });
    let body: Json;
    try {
      body = response.body ? response.json() : null;
    } catch {
      body = response.body;
    }
    return { status: response.statusCode, body, headers: response.headers };
  };
  const get = (url: string) => send(server, 'GET', url);
  const saveVersion = (queryId: string, queryVersion: Json) =>
    send(author, 'POST', `/queries/${encodeURIComponent(queryId)}/versions`, { queryVersion });

  beforeAll(async () => {
    outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ogc-features-'));
    setEnv('FEATURE_QUERIES', 'true');
    setEnv('FEATURE_BACKENDS', 'true');
    setEnv('FEATURE_DATA_GRAPHS', 'true');
    setEnv('FEATURE_OGC', 'true');
    setEnv('SQLIB_OGC_BASE_URL', 'https://maps.example.org');
    setEnv('INTERNAL_BACKEND_TYPE', 'oxigraph-memory');
    setEnv('OXIGRAPH_STORAGE_DIR', path.join(outputDir, 'oxigraph'));
    setEnv('MCP_CATALOGUE', undefined);
    const { oxigraphStoreManager } = await import('../../src/lib/OxigraphStoreManager.js');
    await oxigraphStoreManager.initialize(path.join(outputDir, 'oxigraph'));
    author = await startServer();

    const library = await send(author, 'POST', '/libraries', { name: 'Survey', slug: 'survey', description: 'Survey data.' });
    expect(library.status).toBe(201);
    ids.library = library.body.id;
    const dataGraph = await send(author, 'POST', '/data-graphs', { name: 'Buildings', isPartOf: [ids.library] });
    ids.dataGraph = dataGraph.body.id;
    const graphVersion = await send(author, 'POST', `/data-graphs/${encodeURIComponent(ids.dataGraph)}/versions`, {
      contentString: DATA,
      contentFormat: 'text/turtle',
    });
    expect(graphVersion.status).toBeLessThan(300);
    const backend = await send(author, 'POST', '/backends', {
      name: 'Survey store',
      backendType: 'oxigraphMemory',
      oxigraphConfig: JSON.stringify({ storeType: 'ephemeral', mode: 'ephemeral', sources: [{ dataGraphId: ids.dataGraph }] }),
    });
    expect(backend.status).toBe(201);
    ids.backend = backend.body.id;
    for (const [key, text] of Object.entries({ collections: COLLECTIONS, items: ITEMS, item: ITEM, queryables: QUERYABLES })) {
      const query = await send(author, 'POST', '/queries', { name: `Buildings ${key}`, isPartOf: [ids.library], defaultBackend: backend.body.id });
      ids[`${key}Query`] = query.body.id;
      const saved = await saveVersion(query.body.id, { queryString: text });
      expect(saved.status).toBe(201);
      ids[key] = saved.body.queryVersion?.id ?? saved.body.id;
    }
  }, 120_000);

  afterAll(async () => {
    for (const teardown of teardowns.reverse()) await teardown();
    await fs.rm(outputDir, { recursive: true, force: true });
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const CONTEXT = {
    name: { '@id': 'https://example.org/ns#name' },
    height: { '@id': 'https://example.org/ns#height', '@type': 'http://www.w3.org/2001/XMLSchema#integer' },
  };

  const service = (overrides: Json = {}) => ({
    collectionsQuery: ids.collections,
    collectionQuery: ids.collections,
    itemsQuery: ids.items,
    itemQuery: ids.item,
    queryablesQuery: ids.queryables,
    backend: ids.backend,
    pageSize: 2,
    pageSizeMax: 10,
    ...overrides,
  });

  it('checks the path of a new service', async () => {
    const wrong = await send(author, 'POST', '/ogc-services', { name: 'Survey', path: 'Survey Data', isPartOf: [ids.library] });
    expect(wrong.status).toBe(400);
    const reserved = await send(author, 'POST', '/ogc-services', { name: 'Survey', path: 'survey/items', isPartOf: [ids.library] });
    expect(reserved.status).toBe(400);
    expect(reserved.body.error).toContain('"items"');
    const created = await send(author, 'POST', '/ogc-services', { name: 'Survey', description: 'Survey data.', path: 'survey', isPartOf: [ids.library] });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ path: 'survey' });
    ids.service = created.body.id;
    const clash = await send(author, 'POST', '/ogc-services', { name: 'Again', path: 'survey', isPartOf: [ids.library] });
    expect(clash.status).toBe(409);
  });

  it('checks each query against the reserved names of its slot when a version is saved', async () => {
    const version = (body: Json) => send(author, 'POST', `/ogc-services/${encodeURIComponent(ids.service)}/versions`, body);
    const wrongSlot = await version(service({ itemsQuery: ids.collections }));
    expect(wrongSlot.status).toBe(400);
    expect(wrongSlot.body.error).toContain('itemsQuery');
    expect(wrongSlot.body.error).toContain('must return ?featureId');
    const noId = await version(service({ itemQuery: ids.items }));
    expect(noId.status).toBe(400);
    expect(noId.body.error).toContain('VALUES ?featureId { UNDEF }');
    const wrongTerm = await version(service({ jsonLdContext: { colour: { '@id': 'https://example.org/ns#colour' } } }));
    expect(wrongTerm.status).toBe(400);
    expect(wrongTerm.body.error).toContain('jsonLdContext.colour');
    const noBackend = await version(service({ backend: 'urn:sqlib:backend:gone' }));
    expect(noBackend.status).toBe(400);
    const saved = await version(service({ jsonLdContext: CONTEXT }));
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ itemsQuery: ids.items, pageSize: 2, pageSizeMax: 10 });
    const listed = await send(author, 'GET', `/ogc-services/${encodeURIComponent(ids.service)}`);
    expect(listed.body.problems).toEqual([]);
  });

  it('serves a saved service without a restart, with its JSON-LD context', async () => {
    const collections = await send(author, 'GET', '/ogc/survey/collections');
    expect(collections.status).toBe(200);
    expect(collections.body.collections.map((c: { id: string }) => c.id)).toEqual(['buildings']);
    const links = collections.body.collections[0].links as Array<{ rel: string; href: string }>;
    expect(links.find(l => l.rel === 'http://www.w3.org/ns/json-ld#context')?.href).toBe('https://maps.example.org/ogc/survey/context.jsonld');
    const items = await send(author, 'GET', '/ogc/survey/collections/buildings/items?limit=1');
    expect(items.status).toBe(200);
    expect(items.headers.link).toBe(
      '<https://maps.example.org/ogc/survey/context.jsonld>; rel="http://www.w3.org/ns/json-ld#context"; type="application/ld+json"',
    );
    expect(items.body.features[0].id).toBe('https://example.org/building/a1');
    const context = await send(author, 'GET', '/ogc/survey/context.jsonld');
    expect(context.status).toBe(200);
    expect(context.headers['content-type']).toContain('application/ld+json');
    expect(context.body['@context']).toMatchObject({ id: '@id', properties: '@nest', ...CONTEXT });
  });

  it('serves the longest service path that a URL starts with', async () => {
    const created = await send(author, 'POST', '/ogc-services', { name: 'Survey 2026', path: 'survey/2026', isPartOf: [ids.library] });
    expect(created.status).toBe(201);
    const saved = await send(author, 'POST', `/ogc-services/${encodeURIComponent(created.body.id)}/versions`, service());
    expect(saved.status).toBe(201);
    expect((await send(author, 'GET', '/ogc/survey/2026/')).body.title).toBe('Survey 2026');
    expect((await send(author, 'GET', '/ogc/survey/')).body.title).toBe('Survey');
    expect((await send(author, 'GET', '/ogc/survey/2026/context.jsonld')).status).toBe(404);
  });

  describe('a server started after the service was saved', () => {
    beforeAll(async () => {
      server = await startServer();
    }, 120_000);

    it('serves the landing page, conformance and the API document', async () => {
      const landing = await get('/ogc/survey/');
      expect(landing.status).toBe(200);
      expect(landing.body.title).toBe('Survey');
      expect(landing.body.links.map((link: { rel: string }) => link.rel)).toEqual(['self', 'service-desc', 'conformance', 'data']);
      expect(landing.body.links[0].href).toBe('https://maps.example.org/ogc/survey/');

      const conformance = await get('/ogc/survey/conformance');
      expect(conformance.body.conformsTo).toContain('http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/core');
      expect(conformance.body.conformsTo).not.toContain('http://www.opengis.net/spec/ogcapi-features-3/1.0/conf/filter');

      const api = await get('/ogc/survey/api');
      expect(api.status).toBe(200);
      expect(api.headers['content-type']).toContain('application/vnd.oai.openapi+json');
      expect(api.body.openapi).toBe('3.0.3');
      expect(Object.keys(api.body.paths)).toContain('/collections/{collectionId}/items');
    });

    it('lists the collection, with its extent and links', async () => {
      const collections = await get('/ogc/survey/collections');
      expect(collections.status).toBe(200);
      expect(collections.body.collections).toHaveLength(1);
      const one = await get('/ogc/survey/collections/buildings');
      expect(one.body).toMatchObject({ id: 'buildings', title: 'Buildings', itemType: 'feature' });
      expect(one.body.extent.spatial.bbox).toEqual([[115, -35, 154, -12]]);
      expect(one.body.links.map((link: { rel: string }) => link.rel)).toContain('items');
      expect((await get('/ogc/survey/collections/nope')).status).toBe(404);
      expect((await get('/ogc/nope/collections')).status).toBe(404);
    });

    it('serves the queryables as JSON Schema', async () => {
      const queryables = await get('/ogc/survey/collections/buildings/queryables');
      expect(queryables.status).toBe(200);
      expect(queryables.headers['content-type']).toContain('application/schema+json');
      expect(queryables.body.properties).toEqual({ geometry: { format: 'geometry-any' }, name: { type: 'string', title: 'Name' } });
      expect((await get('/ogc/survey/collections/nope/queryables')).status).toBe(404);
    });

    it('pages the features, with next and prev links', async () => {
      const first = await get('/ogc/survey/collections/buildings/items');
      expect(first.status).toBe(200);
      expect(first.headers['content-type']).toMatch(/^application\/geo\+json/);
      expect(first.body.type).toBe('FeatureCollection');
      expect(first.body.numberReturned).toBe(2);
      expect(first.body.features.map((f: { links: Array<{ href: string }> }) => f.links[0]!.href.split('/').pop())).toEqual(['a1', 'b2']);
      expect(first.body.features[0]).toMatchObject({
        geometry: { type: 'Point', coordinates: [115.86, -31.95] },
        properties: { name: 'Perth Hall', height: 12 },
      });
      const next = first.body.links.find((link: { rel: string }) => link.rel === 'next');
      expect(next.href).toBe('https://maps.example.org/ogc/survey/collections/buildings/items?offset=2');

      const second = await get('/ogc/survey/collections/buildings/items?offset=2');
      expect(second.body.features.map((f: { id: string }) => f.id)).toEqual(['https://example.org/building/c3']);
      const rels = second.body.links.map((link: { rel: string }) => link.rel);
      expect(rels).toContain('prev');
      expect(rels).not.toContain('next');
    });

    it('filters by bbox, datetime and a queryable', async () => {
      const featureIds = (body: Json) => body.features.map((f: { id: string }) => f.id.split('/').pop());
      const bbox = await get('/ogc/survey/collections/buildings/items?bbox=150,-35,153,-30');
      expect(featureIds(bbox.body)).toEqual(['c3']);
      const across = await get('/ogc/survey/collections/buildings/items?bbox=150,-35,-170,-30');
      expect(featureIds(across.body)).toEqual(['c3']);
      const threeD = await get('/ogc/survey/collections/buildings/items?bbox=150,-35,0,153,-30,100');
      expect(featureIds(threeD.body)).toEqual(['c3']);
      const datetime = await get('/ogc/survey/collections/buildings/items?datetime=2025-01-01T00:00:00Z/..');
      expect(featureIds(datetime.body)).toEqual(['b2']);
      const name = await get('/ogc/survey/collections/buildings/items?name=Perth%20Hall');
      expect(featureIds(name.body)).toEqual(['a1']);
      const filter = (cql: object) => `/ogc/survey/collections/buildings/items?filter-lang=cql2-json&filter=${encodeURIComponent(JSON.stringify(cql))}`;
      const either = await get(filter({ op: 'in', args: [{ property: 'name' }, ['Perth Hall', 'Sydney Store']] }));
      expect(featureIds(either.body)).toEqual(['a1', 'c3']);
      const both = await get(`${filter({ op: 'in', args: [{ property: 'name' }, ['Perth Hall', 'Sydney Store']] })}&name=Sydney%20Store`);
      expect(featureIds(both.body)).toEqual(['c3']);
      const none = await get(`${filter({ op: '=', args: [{ property: 'name' }, 'Perth Hall'] })}&name=Sydney%20Store`);
      expect(none.status).toBe(200);
      expect(none.body.features).toEqual([]);
      expect((await get(filter({ op: 'or', args: [] }))).status).toBe(400);
    });

    it('leaves the geometry out when asked', async () => {
      const skipped = await get('/ogc/survey/collections/buildings/items?skipGeometry=true&limit=3');
      expect(skipped.status).toBe(200);
      expect(skipped.body.features).toHaveLength(3);
      for (const feature of skipped.body.features) expect(feature.geometry).toBeNull();
    });

    it('answers 400 for an unknown or malformed parameter', async () => {
      const unknown = await get('/ogc/survey/collections/buildings/items?colour=red');
      expect(unknown.status).toBe(400);
      expect(unknown.body.description).toContain('colour');
      expect((await get('/ogc/survey/collections/buildings/items?bbox=1,2,3')).status).toBe(400);
      expect((await get('/ogc/survey/collections/buildings/items?limit=0')).status).toBe(400);
      expect((await get('/ogc/survey/collections/buildings/items?filter=x')).status).toBe(400);
      expect((await get('/ogc/survey/collections/buildings/items?f=html')).status).toBe(400);
    });

    it('serves the SPARQL of a page only when SQLIB_OGC_SPARQL is true', async () => {
      const one = await get('/ogc/survey/collections/buildings');
      expect(one.body.links.map((link: { rel: string }) => link.rel)).not.toContain('describedby');
      expect((await get('/ogc/survey/collections/buildings/sparql')).status).toBe(404);
      expect((await get('/ogc/survey/collections/buildings/sparql/template')).status).toBe(404);

      setEnv('SQLIB_OGC_SPARQL', 'true');
      try {
        const linked = await get('/ogc/survey/collections/buildings');
        const link = linked.body.links.find((l: { rel: string }) => l.rel === 'describedby');
        expect(link).toMatchObject({ type: 'application/sparql-query; charset=utf-8', title: 'SPARQL query' });
        expect(link.href).toBe('https://maps.example.org/ogc/survey/collections/buildings/sparql');

        const text = await get('/ogc/survey/collections/buildings/sparql?name=Perth%20Hall&offset=2');
        expect(text.status).toBe(200);
        expect(text.headers['content-type']).toMatch(/^application\/sparql-query/);
        expect(text.body).toContain('"Perth Hall"');
        expect(text.body).toMatch(/LIMIT 3\b/);
        expect(text.body).toMatch(/OFFSET 2\b/);
        expect(text.body).not.toContain('LIMIT 0001');
        expect((await get('/ogc/survey/collections/buildings/sparql?colour=red')).status).toBe(400);

        const template = await get('/ogc/survey/collections/buildings/sparql/template');
        expect(template.status).toBe(200);
        expect(template.body).toContain('VALUES ?name { UNDEF }');
        expect(template.body).toContain('?featureId');
        expect(template.body).toContain('LIMIT 0001');
      } finally {
        setEnv('SQLIB_OGC_SPARQL', undefined);
      }
    });

    it('does not show the SPARQL to a caller of /execute who sends a wrong explain token', async () => {
      const response = await server.inject({
        method: 'POST',
        url: '/execute',
        headers: { 'content-type': 'application/json', accept: 'application/sparql-results+json', 'x-sqlib-explain': 'guess' },
        payload: { targetId: ids.items },
      });
      expect(String(response.headers['content-type'])).not.toMatch(/sparql-query/);
      expect(response.body).not.toContain('SELECT');
    });

    it('serves one feature by its id, and 404 for none', async () => {
      const one = await get('/ogc/survey/collections/buildings/items/b2');
      expect(one.status).toBe(200);
      expect(one.body).toMatchObject({ type: 'Feature', id: 'https://example.org/building/b2', properties: { name: 'Darwin Depot' } });
      expect(one.body.links[0].href).toBe('https://maps.example.org/ogc/survey/collections/buildings/items/b2');
      const none = await get('/ogc/survey/collections/buildings/items/zz9');
      expect(none.status).toBe(404);
    });
  });

  describe('a server with MCP_CATALOGUE=published', () => {
    it('serves the collections, and runs the pinned query versions through /execute', async () => {
      setEnv('MCP_CATALOGUE', 'published');
      const published = await startServer();
      const items = await send(published, 'GET', '/ogc/survey/collections/buildings/items?limit=1');
      expect(items.status).toBe(200);
      expect(items.body.features.map((f: { id: string }) => f.id)).toEqual(['https://example.org/building/a1']);
      expect((await send(published, 'GET', '/ogc/survey/conformance')).status).toBe(200);
      expect((await send(published, 'GET', `/queries/${encodeURIComponent(ids.itemsQuery)}`)).status).toBe(404);
    }, 120_000);
  });
});
