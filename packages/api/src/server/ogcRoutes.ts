/**
 * OGC API Features: every OGC service under `/ogc/{path}`, from one wildcard
 * route. See `docs/proposals/ogc-services.md`.
 *
 * Each request looks its path up in the served services
 * (`currentOgcServices`), so a saved service is served at its next request,
 * with no restart and no new route. The longest service path that the URL
 * starts with wins, and the rest of the URL names the OGC resource.
 *
 * The landing page, conformance, the API document and the JSON-LD context are
 * built from the service. Every other resource runs one of the service's five
 * queries through `POST /execute` with `app.inject` and the caller's own
 * `Authorization` header, so a service grants nothing that the same call on
 * the same query version would not. The plugin asks for SPARQL JSON and
 * builds the documents itself.
 *
 * Not under `src/routes/`, for the reason `publishedToolRoutes.ts` gives.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { LightMyRequestResponse } from 'fastify';
import { GEOJSON_MEDIA_TYPE, toFeatureCollection, type Feature, type SelectResults } from '@sparql-query-lib/geojson';
import {
  CRS84_URI,
  OgcRequestError,
  PublishedToolArgumentError,
  buildPublishedExecuteBody,
  combineCql,
  cqlBboxClause,
  cqlEqualsClause,
  cqlQueryableValues,
  ogcCollectionBody,
  ogcConformance,
  ogcItemsParameters,
  ogcJsonLdContext,
  ogcLexicalProperties,
  ogcOpenApiDocument,
  ogcParamKinds,
  ogcQueryablesFromRows,
  parseBbox,
  parseBoolean,
  parseCql2Json,
  parseDatetime,
  parseLimit,
  parseOffset,
  parseQueryableValue,
  queryableSchema,
  splitBbox,
  type Cql2,
  type OgcCollectionRow,
  type OgcQueryable,
} from '@sparql-query-lib/tools';
import { EXPLAIN_HEADER, EXPLAIN_TOKEN, SPARQL_QUERY_TYPE } from '../lib/explainQuery.js';
import { formatText } from '../lib/formatText.js';
import { publicOrigin } from '../config/publicUrl.js';
import { getCacheCoordinator } from '../lib/CacheCoordinatorProvider.js';
import { currentOgcServices, ogcSlotTool, type OgcServiceMap, type OgcServiceSpec, type OgcSlotSpec } from '../lib/ogcServices.js';

const JSON_TYPE = 'application/json';
const OPENAPI_TYPE = 'application/vnd.oai.openapi+json;version=3.0';
const SCHEMA_TYPE = 'application/schema+json';
const SPARQL_JSON = 'application/sparql-results+json';
const QUERYABLES_REL = 'http://www.opengis.net/def/rel/ogc/1.0/queryables';
const JSON_LD_TYPE = 'application/ld+json';
/** The link relation a JSON-LD processor follows to the context of a plain JSON document (JSON-LD 1.1 §6.1). */
const JSON_LD_CONTEXT_REL = 'http://www.w3.org/ns/json-ld#context';
const CRS84_SPELLINGS = new Set([CRS84_URI, CRS84_URI.replace('http://', 'https://')]);

/** Headers worth passing back from `/execute`. */
const FORWARDED_HEADERS = ['server-timing', 'cache-control'];
/** `SQLIB_OGC_SPARQL=true` gives each collection a `sparql` route and link. */
const showSparql = (): boolean => process.env.SQLIB_OGC_SPARQL === 'true';

type Query = Record<string, string | string[] | undefined>;

type Link = { rel: string; type?: string; title?: string; href: string };

/** An answer other than 200, with its message. */
class OgcAnswer extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

/** A request resolved to its service and the OGC resource under it. */
type Target = {
  service: OgcServiceSpec;
  /** The service's absolute URL. */
  root: string;
  /** The resource path after the service path, split: `[]` is the landing page. */
  segments: string[];
};

export async function registerOgcRoutes(
  app: FastifyInstance,
  options: {
    /** The prefix the API's routes are registered under, which `inject` needs. */
    basePath: string;
    /** The prefix clients see, for links when `SQLIB_OGC_BASE_URL` is unset. */
    publicBasePath: string;
    /** The served services. Tests give their own; the server reads the store. */
    services?: () => OgcServiceMap;
  },
): Promise<void> {
  const { basePath, publicBasePath } = options;
  const servedServices = options.services ?? currentOgcServices;

  /**
   * The queryables of each collection of each service version, read once by
   * the first caller who needs them. A new map of services (after any store
   * write) drops them, and a failed read is not kept.
   */
  let queryablesFor: OgcServiceMap | null = null;
  const queryablesCache = new Map<string, Record<string, OgcQueryable>>();

  const serviceRoot = (request: FastifyRequest, path: string): string => {
    const configured = process.env.SQLIB_OGC_BASE_URL?.trim().replace(/\/+$/, '');
    const base = configured || `${publicOrigin(request)}${publicBasePath}`;
    return `${base}/ogc/${path}`;
  };

  /** The service whose path is the longest prefix of the URL, and the rest of the URL. */
  const targetOf = (request: FastifyRequest): Target => {
    const rest = String((request.params as { '*'?: string })['*'] ?? '');
    const parts = rest.split('/').map(part => decodeURIComponent(part));
    const trailing = parts.length > 1 && parts[parts.length - 1] === '';
    if (trailing) parts.pop();
    const services = servedServices();
    for (let length = Math.min(3, parts.length); length >= 1; length -= 1) {
      const path = parts.slice(0, length).join('/');
      const service = services.byPath.get(path);
      if (service) return { service, root: serviceRoot(request, path), segments: parts.slice(length) };
      const problems = services.broken.get(path);
      if (problems) throw new OgcAnswer(503, `The OGC service at "${path}" cannot be served: ${problems.join(' ')}`);
    }
    throw new OgcAnswer(404, `No OGC service at "${rest}".`);
  };

  /** `f` on a JSON document: `json`, or absent. */
  const checkJsonFormat = (request: FastifyRequest, formats: string[] = ['json']) => {
    const f = lastValue((request.query as Query).f);
    if (f !== undefined && !formats.includes(f)) {
      throw new OgcAnswer(400, `f: "${f}" is not a format of this resource. Use ${formats.join(' or ')}.`);
    }
  };

  app.get('/ogc/*', { schema: { hide: true } }, async (request, reply) => {
    try {
      return await dispatch(request, reply);
    } catch (error) {
      if (error instanceof OgcAnswer || error instanceof OgcRequestError || error instanceof PublishedToolArgumentError) {
        const status = error instanceof OgcAnswer ? error.statusCode : 400;
        return reply.code(status).header('content-type', JSON_TYPE).send({ code: String(status), description: error.message });
      }
      throw error;
    }
  });

  async function dispatch(request: FastifyRequest, reply: FastifyReply) {
    const target = targetOf(request);
    const [first, collectionId, third, featureId, ...more] = target.segments;
    if (first === undefined) return landing(request, reply, target);
    if (target.segments.length === 1) {
      if (first === 'conformance') return conformance(request, reply, target);
      if (first === 'api') return apiDocument(request, reply, target);
      if (first === 'collections') return collections(request, reply, target);
      if (first === 'context.jsonld') return context(reply, target);
    }
    if (first === 'collections' && collectionId !== undefined && more.length === 0) {
      if (third === undefined) return collection(request, reply, target, collectionId);
      if (featureId === undefined) {
        if (third === 'queryables') return queryables(request, reply, target, collectionId);
        if (third === 'items') return runItems(request, reply, target, collectionId, null);
        if (third === 'sparql' && showSparql()) return runItems(request, reply, target, collectionId, null, true);
      } else {
        if (third === 'items') return runItems(request, reply, target, collectionId, featureId);
        if (third === 'sparql' && featureId === 'template' && showSparql()) return template(request, reply, target);
      }
    }
    throw new OgcAnswer(404, `No resource "${target.segments.join('/')}" in the OGC service "${target.service.path}".`);
  }

  function landing(request: FastifyRequest, reply: FastifyReply, { service, root }: Target) {
    checkJsonFormat(request);
    return reply.header('content-type', JSON_TYPE).send({
      title: service.title,
      ...(service.description ? { description: service.description } : {}),
      links: [
        { rel: 'self', type: JSON_TYPE, title: 'This document', href: `${root}/` },
        { rel: 'service-desc', type: OPENAPI_TYPE, title: 'The API definition', href: `${root}/api` },
        { rel: 'conformance', type: JSON_TYPE, title: 'Conformance classes', href: `${root}/conformance` },
        { rel: 'data', type: JSON_TYPE, title: 'Collections', href: `${root}/collections` },
      ],
    });
  }

  function conformance(request: FastifyRequest, reply: FastifyReply, { service }: Target) {
    checkJsonFormat(request);
    return reply.header('content-type', JSON_TYPE).send({ conformsTo: ogcConformance(service.slots.items.roles) });
  }

  function apiDocument(request: FastifyRequest, reply: FastifyReply, { service, root }: Target) {
    checkJsonFormat(request);
    const document = ogcOpenApiDocument({
      title: service.title,
      description: service.description,
      serviceUrl: root,
      items: service.slots.items.roles,
      queryables: {},
      pageSize: { default: service.pageSize, max: service.pageSizeMax },
    });
    return reply.header('content-type', OPENAPI_TYPE).send(JSON.stringify(document));
  }

  /**
   * The JSON-LD context of a service with JSON-LD terms. The `items`
   * responses name it in a `Link` header, so a JSON-LD processor reads the
   * GeoJSON as RDF and a GeoJSON client sees no change.
   */
  function context(reply: FastifyReply, { service }: Target) {
    if (!service.context) throw new OgcAnswer(404, `The OGC service "${service.path}" has no JSON-LD context.`);
    return reply.header('content-type', JSON_LD_TYPE).send(ogcJsonLdContext(service.context));
  }

  /** Run a body through `/execute` as the caller. With `explain`, get the SPARQL text it would run. */
  const execute = async (request: FastifyRequest, payload: object, explain = false) => {
    const headers: Record<string, string> = { 'content-type': JSON_TYPE, accept: SPARQL_JSON };
    if (typeof request.headers.authorization === 'string') headers.authorization = request.headers.authorization;
    if (explain) headers[EXPLAIN_HEADER] = EXPLAIN_TOKEN;
    return app.inject({ method: 'POST', url: `${basePath}/execute`, headers, payload });
  };

  /** Run one query of the service with the values of its reserved variables. */
  const run = async (
    request: FastifyRequest,
    service: OgcServiceSpec,
    slot: OgcSlotSpec,
    values: Record<string, unknown>,
    queryables: Record<string, OgcQueryable> = {},
    explain = false,
  ): Promise<LightMyRequestResponse> => {
    const tool = ogcSlotTool(service, slot, ogcParamKinds(slot.roles, queryables));
    return execute(request, buildPublishedExecuteBody(tool, values), explain);
  };

  /** The rows of a 200 answer, else an `OgcAnswer` with the status and the reason. */
  const rowsOf = (response: LightMyRequestResponse, what: string): SelectResults => {
    if (response.statusCode !== 200) {
      const status = response.statusCode === 401 || response.statusCode === 403 || response.statusCode === 400 ? response.statusCode : 502;
      throw new OgcAnswer(status, `The ${what} could not be read: ${errorText(response.body)}`);
    }
    return JSON.parse(response.body) as SelectResults;
  };

  /** The collection row of one collection, from the collection query. 404 when there is none. */
  const collectionRow = async (request: FastifyRequest, service: OgcServiceSpec, collectionId: string): Promise<OgcCollectionRow> => {
    const results = rowsOf(await run(request, service, service.slots.collection, { collectionId }), 'collection');
    const row = results.results.bindings.map(plainRow).find(candidate => candidate.collectionId === collectionId);
    if (!row) throw new OgcAnswer(404, `No collection "${collectionId}" in "${service.path}".`);
    return row;
  };

  const collectionDocument = (target: Target, row: OgcCollectionRow) => {
    const id = row.collectionId ?? '';
    const href = `${target.root}/collections/${encodeURIComponent(id)}`;
    const title = row.title ?? id;
    const links: Link[] = [
      { rel: 'self', type: JSON_TYPE, title, href },
      { rel: 'items', type: GEOJSON_MEDIA_TYPE, title: `${title} features`, href: `${href}/items` },
      { rel: QUERYABLES_REL, type: SCHEMA_TYPE, title: 'Queryables', href: `${href}/queryables` },
    ];
    if (showSparql()) links.push({ rel: 'describedby', type: SPARQL_QUERY_TYPE, title: 'SPARQL query', href: `${href}/sparql` });
    if (target.service.context) links.push({ rel: JSON_LD_CONTEXT_REL, type: JSON_LD_TYPE, title: 'JSON-LD context', href: `${target.root}/context.jsonld` });
    return { ...ogcCollectionBody(row), links };
  };

  async function collections(request: FastifyRequest, reply: FastifyReply, target: Target) {
    checkJsonFormat(request);
    const results = rowsOf(await run(request, target.service, target.service.slots.collections, {}), 'collections');
    const seen = new Set<string>();
    const documents = [];
    for (const row of results.results.bindings.map(plainRow)) {
      if (row.collectionId === undefined) continue;
      if (seen.has(row.collectionId)) {
        throw new OgcAnswer(500, `The collections query returns the collection "${row.collectionId}" more than once; it must return one row per collection.`);
      }
      seen.add(row.collectionId);
      documents.push(collectionDocument(target, row));
    }
    return reply.header('content-type', JSON_TYPE).send({
      links: [{ rel: 'self', type: JSON_TYPE, title: 'Collections', href: `${target.root}/collections` }],
      collections: documents,
    });
  }

  async function collection(request: FastifyRequest, reply: FastifyReply, target: Target, collectionId: string) {
    checkJsonFormat(request);
    const row = await collectionRow(request, target.service, collectionId);
    return reply.header('content-type', JSON_TYPE).send(collectionDocument(target, row));
  }

  /**
   * The queryables of the items query for one collection: their types,
   * titles and values from the queryables query, kept per service version
   * and collection. With no queryables query, each is a string.
   */
  async function queryablesOf(request: FastifyRequest, service: OgcServiceSpec, collectionId: string): Promise<Record<string, OgcQueryable>> {
    const names = service.slots.items.roles.queryables;
    const slot = service.slots.queryables;
    if (!slot || names.length === 0) return ogcQueryablesFromRows([], names);
    const services = servedServices();
    if (queryablesFor !== services) {
      queryablesFor = services;
      queryablesCache.clear();
    }
    const key = `${service.versionId} ${slot.roles.collectionIdInput ? collectionId : ''}`;
    const known = queryablesCache.get(key);
    if (known) return known;
    const values = slot.roles.collectionIdInput ? { collectionId } : {};
    const results = rowsOf(await run(request, service, slot, values), 'queryables');
    const found = ogcQueryablesFromRows(results.results.bindings.map(plainRow), names);
    queryablesCache.set(key, found);
    return found;
  }

  async function queryables(request: FastifyRequest, reply: FastifyReply, target: Target, collectionId: string) {
    checkJsonFormat(request);
    const { service } = target;
    const [row, found] = await Promise.all([collectionRow(request, service, collectionId), queryablesOf(request, service, collectionId)]);
    const properties: Record<string, unknown> = {};
    if (service.slots.items.roles.filter) properties.geometry = { format: 'geometry-any' };
    for (const [name, queryable] of Object.entries(found)) properties[name] = queryableSchema(queryable);
    return reply.header('content-type', SCHEMA_TYPE).send({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $id: `${target.root}/collections/${encodeURIComponent(collectionId)}/queryables`,
      type: 'object',
      title: row.title ?? collectionId,
      properties,
      additionalProperties: false,
    });
  }

  /**
   * The item query's text as stored: the template that `sparql` shows with a
   * request's arguments in place. Read through `GET /queries/{id}/versions/{n}`
   * as the caller, so a caller who may not read the query gets that answer.
   */
  async function template(request: FastifyRequest, reply: FastifyReply, { service }: Target) {
    const slot = service.slots.items;
    const version = getCacheCoordinator().get(slot.versionId) as { isPartOf?: string; version?: number } | null;
    if (!version?.isPartOf || version.version === undefined) throw new OgcAnswer(404, 'The items query version is not in the store.');
    const headers: Record<string, string> = { accept: JSON_TYPE };
    if (typeof request.headers.authorization === 'string') headers.authorization = request.headers.authorization;
    const response = await app.inject({
      method: 'GET',
      url: `${basePath}/queries/${encodeURIComponent(version.isPartOf)}/versions/${version.version}`,
      headers,
    });
    if (response.statusCode !== 200) throw new OgcAnswer(response.statusCode, `The query could not be read: ${errorText(response.body)}`);
    const body = JSON.parse(response.body) as { queryString?: string; queryVersion?: { queryString?: string } };
    return reply.header('content-type', SPARQL_QUERY_TYPE).send(body.queryString ?? body.queryVersion?.queryString ?? '');
  }

  async function runItems(
    request: FastifyRequest,
    reply: FastifyReply,
    target: Target,
    collectionId: string,
    featureId: string | null,
    explain = false,
  ) {
    const { service } = target;
    const slot = featureId === null ? service.slots.items : service.slots.item;
    const roles = slot.roles;
    const query = request.query as Query;
    const allowed = new Set(featureId === null ? ogcItemsParameters(roles) : ['f']);
    for (const key of Object.keys(query)) {
      if (!allowed.has(key)) throw new OgcAnswer(400, `"${key}" is not a parameter of this ${featureId === null ? 'collection' : 'feature'}.`);
    }
    const one = (key: string) => lastValue(query[key]);
    checkJsonFormat(request, ['geojson', 'json']);

    const found = featureId === null ? await queryablesOf(request, service, collectionId) : {};
    const values: Record<string, unknown> = {};
    if (roles.collectionIdInput) values.collectionId = collectionId;
    if (featureId !== null) values.featureId = featureId;
    const limit = featureId === null ? parseLimit(one('limit'), { default: service.pageSize, max: service.pageSizeMax }) : 1;
    const offset = featureId === null ? parseOffset(one('offset')) : 0;
    const skipGeometry = one('skipGeometry') !== undefined && parseBoolean('skipGeometry', one('skipGeometry')!);
    if (skipGeometry && roles.skipGeometry) values.skipGeometry = true;

    const bboxRaw = one('bbox');
    const datetimeRaw = one('datetime');
    const bbox = bboxRaw === undefined ? null : parseBbox(bboxRaw);
    const datetime = datetimeRaw === undefined ? null : parseDatetime(datetimeRaw);
    if (datetime) {
      if (datetime.start !== null) values.datetimeStart = datetime.start;
      if (datetime.end !== null) values.datetimeEnd = datetime.end;
    }
    const fromParams = roles.queryables
      .filter(name => one(name) !== undefined)
      .map(name => ({ name, value: parseQueryableValue(name, found[name]?.type ?? 'string', one(name)!) }));

    let matchesNothing = false;
    if (!roles.filter) {
      if (bbox) {
        // A box across the antimeridian goes as two rows, east part and west part.
        const boxes = splitBbox(bbox);
        (['minx', 'miny', 'maxx', 'maxy'] as const).forEach((name, index) => (values[name] = boxes.map(box => box[index])));
      }
      for (const [name, list] of chosenValues(found, roles.queryables, fromParams, one('filter'), one('filter-lang'))) {
        if (list.length === 0) matchesNothing = true;
        values[name] = list;
      }
    } else {
      // cql2 mode: the request's filter, bbox and queryables go to the query as one CQL2-JSON filter.
      const clauses: Cql2[] = [];
      const filterRaw = one('filter');
      if (filterRaw !== undefined) {
        const lang = one('filter-lang');
        if (lang !== undefined && lang !== 'cql2-json') throw new OgcAnswer(400, 'filter-lang: this collection accepts filter-lang=cql2-json only.');
        const crs = one('filter-crs');
        if (crs !== undefined && !CRS84_SPELLINGS.has(crs)) throw new OgcAnswer(400, `filter-crs: only ${CRS84_URI} is supported.`);
        clauses.push(parseCql2Json(filterRaw));
      }
      if (bbox) clauses.push(cqlBboxClause('geometry', bbox));
      for (const { name, value } of fromParams) clauses.push(cqlEqualsClause(name, value));
      const combined = combineCql(clauses);
      if (combined) values.filter = JSON.stringify(combined);
      const cursor = one('cursor');
      if (cursor !== undefined && roles.cursor) values.cursor = cursor;
    }
    if (roles.limit) values[roles.limit] = limit + 1;
    if (roles.offset) values[roles.offset] = offset;

    if (matchesNothing) {
      if (explain) return reply.header('content-type', SPARQL_QUERY_TYPE).send('');
      return sendFeatures(request, reply, target, slot, collectionId, featureId, { head: { vars: [] }, results: { bindings: [] } }, { limit, offset, skipGeometry, bbox: null });
    }
    // The collection must exist: its row is read beside the features.
    const [, response] = await Promise.all([
      explain ? Promise.resolve(null) : collectionRow(request, service, collectionId),
      run(request, service, slot, values, found, explain),
    ]);
    if (explain && response.statusCode === 200) {
      return reply.header('content-type', SPARQL_QUERY_TYPE).send(readableSparql(response.body));
    }
    for (const name of FORWARDED_HEADERS) {
      const value = response.headers[name];
      if (value !== undefined) reply.header(name, value);
    }
    if (response.statusCode !== 200) {
      const text = response.body;
      if (/\[LUC_CURSOR_(MALFORMED|OTHER_SORT)\]/.test(text)) throw new OgcAnswer(400, 'cursor: the value is not a cursor of this collection.');
      if (text.includes('[LUC_ENTITY_SORT_NEEDS_REBUILD]')) throw new OgcAnswer(500, 'The index needs a rebuild before it can page this collection.');
      const contentType = response.headers['content-type'];
      if (contentType) reply.header('content-type', contentType);
      return reply.code(response.statusCode).send(response.rawPayload);
    }
    const results = JSON.parse(response.body) as SelectResults;
    return sendFeatures(request, reply, target, slot, collectionId, featureId, results, { limit, offset, skipGeometry, bbox });
  }

  function sendFeatures(
    request: FastifyRequest,
    reply: FastifyReply,
    target: Target,
    slot: OgcSlotSpec,
    collectionId: string,
    featureId: string | null,
    results: SelectResults,
    page: { limit: number; offset: number; skipGeometry: boolean; bbox: [number, number, number, number] | null },
  ) {
    const { service, root: serviceRoot } = target;
    const roles = slot.roles;
    const query = request.query as Query;
    const vars = results.head.vars;
    const properties = new Set(roles.properties);
    // When no row binds the geometry, some stores leave its column out of `head.vars`: those features have no geometry.
    const hasGeometry = roles.outputs.includes('geometry') && vars.includes('geometry');
    const serialized = toFeatureCollection(results, {
      idVar: 'featureId',
      ...(hasGeometry ? { geometryVar: 'geometry' } : {}),
      noGeometry: !hasGeometry || page.skipGeometry,
      omitVars: vars.filter(name => !properties.has(name)),
      lexicalVars: ogcLexicalProperties(service.context),
    });
    // No rows: some stores then leave unbound columns out of `head.vars`, so there is nothing to check.
    if (!serialized.ok && results.results.bindings.length > 0) {
      throw new OgcAnswer(500, `The ${slot.slot} query result is not features: ${serialized.detail}`);
    }
    const rows = results.results.bindings;
    // A bbox sent as two rows (across the antimeridian) can match a feature twice.
    const twoBoxes = !roles.filter && page.bbox !== null && splitBbox(page.bbox).length > 1;
    const seen = new Set<string>();
    const features: Array<{ feature: Feature; featureId: string | undefined }> = [];
    (serialized.ok ? serialized.collection.features : []).forEach((feature, index) => {
      const row = rows[index];
      const id = row?.featureId?.value;
      if (id !== undefined) {
        if (seen.has(id)) {
          if (twoBoxes) return;
          throw new OgcAnswer(500, `The ${slot.slot} query returns feature "${id}" more than once; it must return one row per feature.`);
        }
        seen.add(id);
      }
      // `?feature` is the feature's IRI: the id that a JSON-LD processor reads.
      const iri = row?.feature;
      if (iri?.type === 'uri') feature.id = iri.value;
      features.push({ feature, featureId: id });
    });

    const root = `${serviceRoot}/collections/${encodeURIComponent(collectionId)}`;
    const featureLinks = (id: string | undefined): Link[] => [
      ...(id !== undefined ? [{ rel: 'self', type: GEOJSON_MEDIA_TYPE, href: `${root}/items/${encodeURIComponent(id)}` }] : []),
      { rel: 'collection', type: JSON_TYPE, href: root },
    ];

    reply.header('content-type', GEOJSON_MEDIA_TYPE);
    if (service.context) reply.header('link', `<${serviceRoot}/context.jsonld>; rel="${JSON_LD_CONTEXT_REL}"; type="${JSON_LD_TYPE}"`);
    if (featureId !== null) {
      const match = features.find(entry => entry.featureId === featureId) ?? features[0];
      if (!match) throw new OgcAnswer(404, `No feature "${featureId}" in "${collectionId}".`);
      return reply.send({ ...match.feature, links: featureLinks(match.featureId) });
    }

    const { limit, offset } = page;
    const shown = features.slice(0, limit);
    const itemsUrl = (changes: Record<string, string | null>) => {
      const params = new URLSearchParams();
      for (const [key, raw] of Object.entries(query)) {
        if (key in changes || raw === undefined) continue;
        for (const value of Array.isArray(raw) ? raw : [raw]) params.append(key, value);
      }
      for (const [key, value] of Object.entries(changes)) if (value !== null) params.set(key, value);
      const text = params.toString();
      return `${root}/items${text ? `?${text}` : ''}`;
    };
    const links: Link[] = [
      { rel: 'self', type: GEOJSON_MEDIA_TYPE, title: 'This page', href: itemsUrl({}) },
      { rel: 'collection', type: JSON_TYPE, href: root },
    ];
    const cursorPaging = roles.cursor && roles.outputs.includes('nextCursor');
    if (features.length > limit) {
      if (cursorPaging) {
        const cursor = rows[limit - 1]?.nextCursor?.value;
        if (cursor) links.push({ rel: 'next', type: GEOJSON_MEDIA_TYPE, title: 'Next page', href: itemsUrl({ cursor, offset: null }) });
      } else if (roles.offset) {
        links.push({ rel: 'next', type: GEOJSON_MEDIA_TYPE, title: 'Next page', href: itemsUrl({ offset: String(offset + limit) }) });
      }
    }
    if (roles.offset && offset > 0 && lastValue(query.cursor) === undefined) {
      links.push({ rel: 'prev', type: GEOJSON_MEDIA_TYPE, title: 'Previous page', href: itemsUrl({ offset: String(Math.max(0, offset - limit)) }) });
    }

    const envelope: Record<string, unknown> = {
      type: 'FeatureCollection',
      features: shown.map(entry => ({ ...entry.feature, links: featureLinks(entry.featureId) })),
      links,
      timeStamp: new Date().toISOString(),
      numberReturned: shown.length,
    };
    if (roles.outputs.includes('numberMatched')) {
      const matched = Number(rows[0]?.numberMatched?.value);
      if (Number.isSafeInteger(matched)) envelope.numberMatched = matched;
      else if (rows.length === 0) envelope.numberMatched = 0;
    }
    return reply.send(envelope);
  }
}

function lastValue(raw: string | string[] | undefined): string | undefined {
  return Array.isArray(raw) ? raw[raw.length - 1] : raw;
}

/** A result row as plain values, by variable name. */
function plainRow(binding: Record<string, { value: string } | undefined>): OgcCollectionRow {
  const row: OgcCollectionRow = {};
  for (const [name, term] of Object.entries(binding)) if (term) row[name] = term.value;
  return row;
}

function errorText(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: unknown; message?: unknown };
    return String(parsed.error ?? parsed.message ?? body);
  } catch {
    return body;
  }
}

/** The SPARQL text with blank lines dropped and its layout tidied. Text that does not parse comes back with only the blank lines dropped. */
function readableSparql(text: string): string {
  const compact = text.replace(/^[ \t]*\n/gm, '');
  try {
    return formatText(compact, 'sparql');
  } catch {
    return compact;
  }
}

/**
 * values mode: the values of each queryable, from its URL parameter and from
 * a CQL2-JSON `filter`. A queryable named in both keeps the values both allow.
 */
function chosenValues(
  found: Record<string, OgcQueryable>,
  names: string[],
  fromParams: Array<{ name: string; value: unknown }>,
  filterRaw: string | undefined,
  lang: string | undefined,
): Map<string, unknown[]> {
  const chosen = new Map<string, unknown[]>(fromParams.map(({ name, value }) => [name, [value]]));
  if (filterRaw === undefined) return chosen;
  if (lang !== undefined && lang !== 'cql2-json') throw new OgcAnswer(400, 'filter-lang: this collection accepts filter-lang=cql2-json only.');
  for (const [name, list] of cqlQueryableValues(parseCql2Json(filterRaw), new Set(names))) {
    const typed = list.map(item => parseQueryableValue(name, found[name]?.type ?? 'string', String(item)));
    const before = chosen.get(name);
    chosen.set(name, before ? before.filter(value => typed.some(other => other === value)) : typed);
  }
  return chosen;
}
