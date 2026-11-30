/**
 * The `cql2` mode of the OGC routes, over a stand-in `/execute` that records
 * each body and answers as a search index would. What is checked here is the
 * call sqlib builds: the filter it sends, the paging, and how the answer
 * becomes features.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { ogcQueryRoles, type OgcQueryShape, type OgcQuerySlot } from '@sparql-query-lib/tools';
import { registerOgcRoutes } from '../../src/server/ogcRoutes.js';
import type { OgcServiceMap, OgcServiceSpec, OgcSlotSpec } from '../../src/lib/ogcServices.js';

const WKT = 'http://www.opengis.net/ont/geosparql#wktLiteral';

const SHAPES: Record<OgcQuerySlot, OgcQueryShape> = {
  collections: { isSelect: true, inputs: { tables: [['collectionId']], limits: [], offsets: [] }, outputs: ['collectionId', 'title'] },
  collection: { isSelect: true, inputs: { tables: [['collectionId']], limits: [], offsets: [] }, outputs: ['collectionId', 'title'] },
  items: {
    isSelect: true,
    inputs: { tables: [['collectionId'], ['filter'], ['cursor'], ['name']], limits: ['1'], offsets: [] },
    outputs: ['featureId', 'geometry', 'name', 'numberMatched', 'nextCursor'],
  },
  item: {
    isSelect: true,
    inputs: { tables: [['collectionId'], ['featureId']], limits: [], offsets: [] },
    outputs: ['featureId', 'geometry', 'name'],
  },
  queryables: { isSelect: true, inputs: { tables: [], limits: [], offsets: [] }, outputs: ['property', 'type', 'title'] },
};

function slot(name: OgcQuerySlot): OgcSlotSpec {
  const { roles, problems } = ogcQueryRoles(name, SHAPES[name]);
  expect(problems).toEqual([]);
  return { slot: name, queryId: `urn:q:${name}`, queryName: name, libraryId: 'urn:lib', versionId: `urn:q:${name}:v1`, version: 1, inputs: SHAPES[name].inputs, roles };
}

const service: OgcServiceSpec = {
  serviceId: 'urn:service',
  path: 'survey',
  title: 'Survey',
  versionId: 'urn:service:v1',
  version: 1,
  backendId: 'urn:backend',
  pageSize: 2,
  pageSizeMax: 100,
  context: null,
  slots: { collections: slot('collections'), collection: slot('collection'), items: slot('items'), item: slot('item'), queryables: slot('queryables') },
};
const services: OgcServiceMap = { byPath: new Map([['survey', service]]), problems: new Map(), broken: new Map() };

const literal = (value: string, datatype?: string) => ({ type: 'literal', value, ...(datatype ? { datatype } : {}) });

function featureRow(id: string, cursor: string) {
  return {
    featureId: literal(id),
    geometry: literal('POINT(115 -31)', WKT),
    name: literal(`Building ${id}`),
    numberMatched: literal('7', 'http://www.w3.org/2001/XMLSchema#long'),
    nextCursor: literal(cursor),
  };
}

describe('OGC routes in cql2 mode', () => {
  let app: FastifyInstance;
  const calls: Array<{ body: Record<string, unknown>; authorization?: string }> = [];
  let answer: { status: number; body: unknown } | null = null;

  beforeAll(async () => {
    app = Fastify({ logger: false });
    app.post('/execute', async (request, reply) => {
      const body = request.body as Record<string, unknown>;
      calls.push({ body, authorization: request.headers.authorization });
      if (body.targetId === service.slots.collection.versionId) {
        return reply.send({ head: { vars: ['collectionId', 'title'] }, results: { bindings: [{ collectionId: literal('buildings'), title: literal('Buildings') }] } });
      }
      if (body.targetId === service.slots.queryables!.versionId) {
        return reply.send({ head: { vars: ['property', 'type', 'title'] }, results: { bindings: [{ property: literal('name'), type: literal('string'), title: literal('Name') }] } });
      }
      if (answer) return reply.code(answer.status).send(answer.body);
      return reply.send({
        head: { vars: ['featureId', 'geometry', 'name', 'numberMatched', 'nextCursor'] },
        results: { bindings: [featureRow('a1', 'c1'), featureRow('b2', 'c2'), featureRow('c3', 'c3')] },
      });
    });
    await registerOgcRoutes(app, { basePath: '', publicBasePath: '', services: () => services });
    await app.ready();
  });

  afterAll(() => app.close());

  const get = async (url: string) => {
    calls.length = 0;
    const response = await app.inject({ method: 'GET', url, headers: { authorization: 'Bearer t' } });
    return { status: response.statusCode, body: response.json() };
  };
  /** The arguments of the last call of one slot, by variable. */
  const lastArguments = (name: OgcQuerySlot = 'items') => {
    const call = calls.filter(entry => entry.body.targetId === service.slots[name]!.versionId).at(-1)!;
    const values: Record<string, string> = {};
    for (const table of (call.body.arguments ?? []) as Array<{ results: { bindings: Array<Record<string, { value: string }>> } }>) {
      for (const [name, term] of Object.entries(table.results.bindings[0] ?? {})) values[name] = term.value;
    }
    for (const limit of (call.body.limits ?? []) as Array<{ name: string; value: number }>) values[`limit ${limit.name}`] = String(limit.value);
    return values;
  };

  it('declares Part 3 and CQL2 conformance', async () => {
    const conformance = await get('/ogc/survey/conformance');
    expect(conformance.body.conformsTo).toContain('http://www.opengis.net/spec/ogcapi-features-3/1.0/conf/filter');
    expect(conformance.body.conformsTo).toContain('http://www.opengis.net/spec/cql2/1.0/conf/cql2-json');
  });

  it('builds the queryables from the queryables query, as the caller', async () => {
    const queryables = await get('/ogc/survey/collections/buildings/queryables');
    expect(queryables.body.properties).toEqual({ geometry: { format: 'geometry-any' }, name: { type: 'string', title: 'Name' } });
  });

  it('runs a plain call with no filter, and pages by cursor', async () => {
    const page = await get('/ogc/survey/collections/buildings/items');
    expect(page.status).toBe(200);
    expect(lastArguments()).toEqual({ collectionId: 'buildings', 'limit 1': '3' });
    expect(calls.at(-1)!.authorization).toBe('Bearer t');
    expect(page.body.numberMatched).toBe(7);
    expect(page.body.numberReturned).toBe(2);
    expect(page.body.features.map((f: { id: string }) => f.id)).toEqual(['a1', 'b2']);
    expect(page.body.features[0].properties).toEqual({ name: 'Building a1' });
    const next = page.body.links.find((link: { rel: string }) => link.rel === 'next');
    expect(next.href).toBe('http://localhost:80/ogc/survey/collections/buildings/items?cursor=c2');

    await get('/ogc/survey/collections/buildings/items?cursor=c2');
    expect(lastArguments().cursor).toBe('c2');
  });

  it('sends the filter, bbox and queryables as one CQL2-JSON filter', async () => {
    const filter = JSON.stringify({ op: '>', args: [{ property: 'height' }, 10] });
    const query = new URLSearchParams({ filter, 'filter-lang': 'cql2-json', bbox: '110,-40,120,-30', name: 'Hall' });
    const page = await get(`/ogc/survey/collections/buildings/items?${query}`);
    expect(page.status).toBe(200);
    expect(JSON.parse(lastArguments().filter!)).toEqual({
      op: 'and',
      args: [
        { op: '>', args: [{ property: 'height' }, 10] },
        { op: 's_intersects', args: [{ property: 'geometry' }, { bbox: [110, -40, 120, -30] }] },
        { op: '=', args: [{ property: 'name' }, 'Hall'] },
      ],
    });
  });

  it('refuses a filter that is not CQL2-JSON, before the call', async () => {
    const text = await get('/ogc/survey/collections/buildings/items?filter=name%3D%27x%27');
    expect(text.status).toBe(400);
    expect(text.body.description).toContain('cql2-json');
    expect(calls.some(call => call.body.targetId === service.slots.items.versionId)).toBe(false);
  });

  it('finds one feature with the item query', async () => {
    answer = { status: 200, body: { head: { vars: ['featureId', 'geometry', 'name'] }, results: { bindings: [featureRow('b2', 'c1')] } } };
    const one = await get('/ogc/survey/collections/buildings/items/b2');
    answer = null;
    expect(one.status).toBe(200);
    expect(one.body.id).toBe('b2');
    expect(lastArguments('item')).toEqual({ collectionId: 'buildings', featureId: 'b2' });
  });

  it('maps the index cursor errors to 400', async () => {
    answer = { status: 500, body: { error: 'luc:query failed: [LUC_CURSOR_MALFORMED] bad cursor' } };
    const bad = await get('/ogc/survey/collections/buildings/items?cursor=zz');
    answer = null;
    expect(bad.status).toBe(400);
    expect(bad.body.description).toContain('cursor');
  });

  it('passes other errors from /execute through', async () => {
    answer = { status: 403, body: { error: 'Forbidden' } };
    const forbidden = await get('/ogc/survey/collections/buildings/items');
    answer = null;
    expect(forbidden.status).toBe(403);
    expect(forbidden.body).toEqual({ error: 'Forbidden' });
  });

  it('answers 404 for a path no service has', async () => {
    expect((await get('/ogc/nope/collections')).status).toBe(404);
    expect((await get('/ogc/survey/collections/buildings/nothing')).status).toBe(404);
  });
});
