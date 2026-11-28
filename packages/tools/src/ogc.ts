/**
 * OGC API Features services made of queries: the reserved variable names and
 * what each query of a service may declare, the service path rules, and the
 * pure pieces of a request — parsing the OGC parameters, editing a CQL2-JSON
 * filter, and building the documents. Nothing here reads the store or runs a
 * query. See `docs/proposals/ogc-services.md`.
 */
import type { DetectedInputs, ToolParamKind, ToolParamSpec } from './published.js';

/** The OGC parameter names no queryable may take. */
export const OGC_RESERVED_PARAMS: readonly string[] = [
  'f',
  'bbox',
  'datetime',
  'limit',
  'offset',
  'cursor',
  'filter',
  'filter-lang',
  'filter-crs',
  'crs',
  'bbox-crs',
  'properties',
  'sortby',
  'skipGeometry',
];

export const OGC_QUERYABLE_TYPES = ['string', 'number', 'integer', 'boolean', 'date', 'date-time', 'uri'] as const;
export type OgcQueryableType = (typeof OGC_QUERYABLE_TYPES)[number];

/** The most features a page may ask for, whatever a service says. */
export const OGC_MAX_PAGE_SIZE = 10000;

// ---------------------------------------------------------------- service --

/** The five queries of a service, one for each OGC resource. */
export const OGC_QUERY_SLOTS = ['collections', 'collection', 'items', 'item', 'queryables'] as const;
export type OgcQuerySlot = (typeof OGC_QUERY_SLOTS)[number];

/** A service path under `/ogc/`: one to three segments. */
export const OGC_SERVICE_PATH_PATTERN = '^[a-z0-9][a-z0-9-]{0,62}(/[a-z0-9][a-z0-9-]{0,62}){0,2}$';

/** Segments a service path may not hold, so that a request URL splits one way only. */
export const OGC_RESERVED_SEGMENTS: readonly string[] = ['collections', 'conformance', 'api', 'queryables', 'items', 'context.jsonld'];

/** The problem with a service path, or null. */
export function checkOgcServicePath(path: unknown): string | null {
  if (typeof path !== 'string' || !new RegExp(OGC_SERVICE_PATH_PATTERN).test(path)) {
    return 'path must be one to three segments of lower-case letters, digits and "-", such as "rail" or "rail/2026"';
  }
  const reserved = path.split('/').find(segment => OGC_RESERVED_SEGMENTS.includes(segment));
  return reserved ? `path: "${reserved}" is an OGC resource name and cannot be a segment` : null;
}

/** What the server needs to know of a query version to give its variables their roles. */
export type OgcQueryShape = {
  inputs: DetectedInputs;
  /** The variables the SELECT projects. */
  outputs: string[];
  isSelect: boolean;
};

/** The roles a query's reserved names give it. A name the query does not use is a feature the service does not offer. */
export type OgcQueryRoles = {
  /** `?collectionId` alone in a `VALUES` clause. */
  collectionIdInput: boolean;
  /** `?featureId` alone in a `VALUES` clause. */
  featureIdInput: boolean;
  /** `?minx ?miny ?maxx ?maxy` in one `VALUES` clause: `bbox`. */
  bbox: boolean;
  /** `?datetimeStart ?datetimeEnd` in one `VALUES` clause: `datetime`. */
  datetime: boolean;
  skipGeometry: boolean;
  /** `?filter` alone in a `VALUES` clause: cql2 mode. */
  filter: boolean;
  cursor: boolean;
  /** The names of the `LIMIT` and `OFFSET` parameters. */
  limit: string | null;
  offset: string | null;
  /** Other single-variable `VALUES` clauses: the queryables, by variable name. */
  queryables: string[];
  /** Output columns that are not reserved: the feature properties. */
  properties: string[];
  /** Reserved output columns the query projects. */
  outputs: string[];
};

/** Reserved names that are outputs, by slot. */
const RESERVED_OUTPUTS: Record<OgcQuerySlot, readonly string[]> = {
  collections: ['collectionId', 'title', 'description', 'minx', 'miny', 'maxx', 'maxy', 'datetimeStart', 'datetimeEnd'],
  collection: ['collectionId', 'title', 'description', 'minx', 'miny', 'maxx', 'maxy', 'datetimeStart', 'datetimeEnd'],
  items: ['featureId', 'feature', 'geometry', 'numberMatched', 'nextCursor'],
  item: ['featureId', 'feature', 'geometry', 'numberMatched', 'nextCursor'],
  queryables: ['property', 'type', 'title', 'value'],
};

/** Variables that must be alone in their `VALUES` clause. */
const SINGLE_INPUTS = ['collectionId', 'featureId', 'skipGeometry', 'filter', 'cursor'];
const BBOX = ['minx', 'miny', 'maxx', 'maxy'];
const DATETIME = ['datetimeStart', 'datetimeEnd'];
const SLOT_LABEL: Record<OgcQuerySlot, string> = {
  collections: 'collections query',
  collection: 'collection query',
  items: 'items query',
  item: 'item query',
  queryables: 'queryables query',
};

/**
 * The roles of a query in a slot, and the reserved-name rules it breaks.
 * A query that breaks none can serve that slot.
 */
export function ogcQueryRoles(slot: OgcQuerySlot, shape: OgcQueryShape): { roles: OgcQueryRoles; problems: string[] } {
  const label = SLOT_LABEL[slot];
  const problems: string[] = [];
  const roles: OgcQueryRoles = {
    collectionIdInput: false,
    featureIdInput: false,
    bbox: false,
    datetime: false,
    skipGeometry: false,
    filter: false,
    cursor: false,
    limit: shape.inputs.limits[0] ?? null,
    offset: shape.inputs.offsets[0] ?? null,
    queryables: [],
    properties: [],
    outputs: [],
  };
  if (!shape.isSelect) problems.push(`the ${label} must be a SELECT`);
  if (shape.inputs.limits.length > 1) problems.push(`the ${label} has more than one LIMIT parameter`);
  if (shape.inputs.offsets.length > 1) problems.push(`the ${label} has more than one OFFSET parameter`);

  const entityQuery = slot === 'items' || slot === 'item';
  for (const table of shape.inputs.tables) {
    const has = (name: string) => table.includes(name);
    if (BBOX.some(has)) {
      if (table.length === 4 && BBOX.every(has) && entityQuery) roles.bbox = true;
      else problems.push(`?minx ?miny ?maxx ?maxy must be the four variables of one VALUES clause of the items query`);
      continue;
    }
    if (DATETIME.some(has)) {
      if (table.length === 2 && DATETIME.every(has) && entityQuery) roles.datetime = true;
      else problems.push(`?datetimeStart ?datetimeEnd must be the two variables of one VALUES clause of the items query`);
      continue;
    }
    if (table.length !== 1) {
      problems.push(`the VALUES clause of ${table.map(name => `?${name}`).join(' ')} is not one the server fills; give each queryable its own clause`);
      continue;
    }
    const name = table[0]!;
    if (name === 'collectionId') roles.collectionIdInput = true;
    else if (name === 'featureId' && entityQuery) roles.featureIdInput = true;
    else if (name === 'skipGeometry' && entityQuery) roles.skipGeometry = true;
    else if (name === 'filter' && entityQuery) roles.filter = true;
    else if (name === 'cursor' && entityQuery) roles.cursor = true;
    else if (SINGLE_INPUTS.includes(name) || RESERVED_OUTPUTS[slot].includes(name)) problems.push(`?${name} is not an input of the ${label}`);
    else if (entityQuery) {
      if (OGC_RESERVED_PARAMS.includes(name)) problems.push(`?${name} cannot be a queryable: "${name}" is an OGC parameter`);
      else roles.queryables.push(name);
    } else problems.push(`?${name} is not an input of the ${label}`);
  }
  if (roles.cursor && !roles.filter) problems.push('?cursor needs ?filter: cursor paging is cql2 mode');

  const reserved = new Set([...RESERVED_OUTPUTS[slot], ...SINGLE_INPUTS, ...BBOX, ...DATETIME, 'filter', 'cursor']);
  for (const name of shape.outputs) {
    if (RESERVED_OUTPUTS[slot].includes(name)) roles.outputs.push(name);
    else if (entityQuery && !reserved.has(name)) roles.properties.push(name);
  }
  const outputs = new Set(shape.outputs);
  const need = (name: string) => {
    if (!outputs.has(name)) problems.push(`the ${label} must return ?${name}`);
  };
  switch (slot) {
    case 'collections':
      need('collectionId');
      break;
    case 'collection':
      need('collectionId');
      if (!roles.collectionIdInput) problems.push('the collection query must declare VALUES ?collectionId { UNDEF }');
      break;
    case 'items':
      need('featureId');
      break;
    case 'item':
      need('featureId');
      if (!roles.featureIdInput) problems.push('the item query must declare VALUES ?featureId { UNDEF }');
      break;
    case 'queryables':
      need('property');
      break;
  }
  if (slot === 'collections' || slot === 'collection') {
    const box = BBOX.filter(name => outputs.has(name));
    if (box.length && box.length !== 4) problems.push(`the ${label} must return all of ?minx ?miny ?maxx ?maxy, or none`);
  }
  return { roles, problems };
}

/** A queryable as the service advertises it, from the queryables query. */
export type OgcQueryable = {
  type: OgcQueryableType;
  title?: string;
  /** The values of a queryable with a discrete set: its `enum`. */
  values?: unknown[];
};

const QUERYABLE_KIND: Record<OgcQueryableType, ToolParamKind> = {
  string: 'string',
  uri: 'iri',
  number: 'decimal',
  integer: 'integer',
  boolean: 'boolean',
  date: 'date',
  'date-time': 'dateTime',
};

/** The variables the server fills in a query, each with the kind its values have. */
export function ogcParamKinds(roles: OgcQueryRoles, queryables: Record<string, OgcQueryable> = {}): Record<string, ToolParamSpec> {
  const params: Record<string, ToolParamSpec> = {};
  if (roles.collectionIdInput) params.collectionId = { kind: 'string' };
  if (roles.featureIdInput) params.featureId = { kind: 'string' };
  // A list, so that a box across the antimeridian can be sent as two rows.
  if (roles.bbox) for (const name of BBOX) params[name] = { kind: 'decimal', list: true };
  if (roles.datetime) for (const name of DATETIME) params[name] = { kind: 'dateTime' };
  if (roles.skipGeometry) params.skipGeometry = { kind: 'boolean' };
  if (roles.filter) params.filter = { kind: 'string' };
  if (roles.cursor) params.cursor = { kind: 'string' };
  if (roles.limit) params[roles.limit] = { kind: 'integer' };
  if (roles.offset) params[roles.offset] = { kind: 'integer' };
  // A list: several values of one queryable go as rows of its VALUES clause, which matches any of them.
  for (const name of roles.queryables) params[name] = { kind: QUERYABLE_KIND[queryables[name]?.type ?? 'string'], list: !roles.filter };
  return params;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const ABSOLUTE_IRI = /^[A-Za-z][A-Za-z0-9+.-]*:[^\s<>"{}|\\^`]*$/;

// ------------------------------------------------------------- parameters --

/** A request the OGC routes refuse: 400 with this message. */
export class OgcRequestError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'OgcRequestError';
  }
}

/** `bbox=minx,miny,maxx,maxy` in CRS84. Six numbers, and a box across the antimeridian, are refused in v1. */
export function parseBbox(raw: string): [number, number, number, number] {
  const parts = raw.split(',').map(part => part.trim());
  const usage = 'bbox must be four numbers (minx,miny,maxx,maxy) or six (minx,miny,minz,maxx,maxy,maxz)';
  if (parts.length !== 4 && parts.length !== 6) throw new OgcRequestError(usage);
  const numbers = parts.map(Number);
  if (parts.some(part => part === '') || !numbers.every(Number.isFinite)) throw new OgcRequestError(usage);
  // A 3D box filters on its 2D footprint: the heights are dropped.
  const [minx, miny, maxx, maxy] = (
    numbers.length === 6 ? [numbers[0], numbers[1], numbers[3], numbers[4]] : numbers
  ) as [number, number, number, number];
  if (miny < -90 || maxy > 90 || miny > maxy) throw new OgcRequestError('bbox: the latitudes must be within -90..90, south first');
  return [minx, miny, maxx, maxy];
}

/**
 * The bbox as boxes that do not cross the antimeridian: itself, or, when
 * `minx > maxx`, its east part up to 180 and its west part from -180.
 */
export function splitBbox(bbox: [number, number, number, number]): Array<[number, number, number, number]> {
  const [minx, miny, maxx, maxy] = bbox;
  if (minx <= maxx) return [bbox];
  return [
    [minx, miny, 180, maxy],
    [-180, miny, maxx, maxy],
  ];
}

const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/i;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parseInstant(raw: string): string {
  if (DATE_ONLY.test(raw)) return `${raw}T00:00:00Z`;
  if (!RFC3339.test(raw) || Number.isNaN(Date.parse(raw))) {
    throw new OgcRequestError(`datetime: "${raw}" is not an RFC 3339 date-time`);
  }
  return raw;
}

/**
 * `datetime`: an instant, or an interval `start/end` where either end may be
 * `..` or empty. Returns the two ends, `null` for an open one. An instant is
 * both ends.
 */
export function parseDatetime(raw: string): { start: string | null; end: string | null } {
  if (!raw.includes('/')) {
    const instant = parseInstant(raw.trim());
    return { start: instant, end: instant };
  }
  const pieces = raw.split('/');
  if (pieces.length !== 2) throw new OgcRequestError('datetime: an interval is start/end');
  const [a, b] = pieces.map(piece => piece.trim()) as [string, string];
  const start = a === '' || a === '..' ? null : parseInstant(a);
  const end = b === '' || b === '..' ? null : parseInstant(b);
  if (start === null && end === null) throw new OgcRequestError('datetime: at least one end of the interval must be given');
  if (start !== null && end !== null && Date.parse(start) > Date.parse(end)) {
    throw new OgcRequestError('datetime: the start is after the end');
  }
  return { start, end };
}

/** `limit`: at least 1. Above the maximum, the maximum (Core says this is not an error). */
export function parseLimit(raw: string | undefined, pageSize: { default?: number; max?: number } = {}): number {
  const def = pageSize.default ?? 10;
  const max = pageSize.max ?? OGC_MAX_PAGE_SIZE;
  if (raw === undefined) return def;
  if (!/^\d+$/.test(raw.trim())) throw new OgcRequestError('limit must be a whole number of at least 1');
  const value = Number(raw);
  if (value < 1) throw new OgcRequestError('limit must be a whole number of at least 1');
  return Math.min(value, max);
}

export function parseOffset(raw: string | undefined): number {
  if (raw === undefined) return 0;
  if (!/^\d+$/.test(raw.trim())) throw new OgcRequestError('offset must be a whole number');
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value > 2_000_000_000) throw new OgcRequestError('offset is too large');
  return value;
}

export function parseBoolean(name: string, raw: string): boolean {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new OgcRequestError(`${name} must be true or false`);
}

// ------------------------------------------------------------------- CQL2 --

export type Cql2 = unknown;

/** Parse the `filter` parameter as CQL2-JSON. */
export function parseCql2Json(raw: string): Cql2 {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new OgcRequestError('filter is not valid JSON; this collection takes filter-lang=cql2-json');
  }
  if (!isObject(parsed) || typeof parsed.op !== 'string') {
    throw new OgcRequestError('filter must be a CQL2-JSON expression: an object with "op" and "args"');
  }
  return parsed;
}

/**
 * values mode: a CQL2-JSON filter as the values of each queryable. The filter
 * is an `and` of `=` and `in` comparisons, each on a queryable name. Values
 * of one queryable match any of them, and two queryables must both match.
 * A queryable named twice keeps the values both comparisons allow.
 */
export function cqlQueryableValues(node: Cql2, queryables: ReadonlySet<string>): Map<string, unknown[]> {
  const usage = 'filter: this collection takes an "and" of "=" and "in" comparisons on its queryables';
  const found = new Map<string, unknown[]>();
  const add = (name: string, values: unknown[]) => {
    const before = found.get(name);
    found.set(name, before ? before.filter(value => values.some(other => other === value)) : values);
  };
  const visit = (value: unknown) => {
    if (!isObject(value) || typeof value.op !== 'string' || !Array.isArray(value.args)) throw new OgcRequestError(usage);
    const op = value.op.toLowerCase();
    if (op === 'and') {
      value.args.forEach(visit);
      return;
    }
    const [left, right] = value.args as unknown[];
    const name = isObject(left) && typeof left.property === 'string' ? left.property : null;
    if (!name || value.args.length !== 2) throw new OgcRequestError(usage);
    if (!queryables.has(name)) throw new OgcRequestError(`filter: "${name}" is not a queryable of this collection`);
    const values = op === '=' ? [right] : op === 'in' && Array.isArray(right) ? right : null;
    if (!values || !values.every(item => ['string', 'number', 'boolean'].includes(typeof item))) throw new OgcRequestError(usage);
    add(name, values);
  };
  visit(node);
  return found;
}

/** Every `{"property": name}` in a CQL2-JSON tree, in order. */
export function cqlProperties(node: Cql2): string[] {
  const found: string[] = [];
  const walk = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(walk);
    } else if (isObject(value)) {
      if (typeof value.property === 'string' && Object.keys(value).length === 1) found.push(value.property);
      else Object.values(value).forEach(walk);
    }
  };
  walk(node);
  return found;
}

/**
 * The tree with every `{"property": name}` renamed by `rename`. A JSON walk,
 * not a parser: nothing else in the expression is read or changed.
 */
export function renameCqlProperties(node: Cql2, rename: (name: string) => string): Cql2 {
  if (Array.isArray(node)) return node.map(item => renameCqlProperties(item, rename));
  if (!isObject(node)) return node;
  if (typeof node.property === 'string' && Object.keys(node).length === 1) return { property: rename(node.property) };
  return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, renameCqlProperties(value, rename)]));
}

/** Every `{"op": …, "args": [{"property": p}, …]}` in the tree: the operator and the field it applies to. */
export function cqlComparisons(node: Cql2): Array<{ op: string; property: string }> {
  const found: Array<{ op: string; property: string }> = [];
  const walk = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (!isObject(value)) return;
    if (typeof value.op === 'string' && Array.isArray(value.args)) {
      for (const arg of value.args) {
        if (isObject(arg) && typeof arg.property === 'string') found.push({ op: value.op.toLowerCase(), property: arg.property });
      }
    }
    Object.values(value).forEach(walk);
  };
  walk(node);
  return found;
}

export function cqlBboxClause(field: string, bbox: [number, number, number, number]): Cql2 {
  const boxes = splitBbox(bbox).map((box): Cql2 => ({ op: 's_intersects', args: [{ property: field }, { bbox: box }] }));
  return boxes.length === 1 ? boxes[0]! : { op: 'or', args: boxes };
}

/** Range clauses on a temporal field: `>=` the start and `<=` the end, as the index documents. */
export function cqlDatetimeClauses(field: string, range: { start: string | null; end: string | null }): Cql2[] {
  if (range.start !== null && range.start === range.end) {
    return [{ op: '=', args: [{ property: field }, { timestamp: range.start }] }];
  }
  const clauses: Cql2[] = [];
  if (range.start !== null) clauses.push({ op: '>=', args: [{ property: field }, { timestamp: range.start }] });
  if (range.end !== null) clauses.push({ op: '<=', args: [{ property: field }, { timestamp: range.end }] });
  return clauses;
}

export function cqlEqualsClause(field: string, value: string | number | boolean): Cql2 {
  return { op: '=', args: [{ property: field }, value] };
}

/** One clause as it is; several under `and`; none as null. */
export function combineCql(clauses: Cql2[]): Cql2 | null {
  if (clauses.length === 0) return null;
  if (clauses.length === 1) return clauses[0]!;
  return { op: 'and', args: clauses };
}

// --------------------------------------------------------------- documents --

export const CRS84_URI = 'http://www.opengis.net/def/crs/OGC/1.3/CRS84';

export const OGC_CORE_CONFORMANCE = [
  'http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/core',
  'http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/geojson',
  'http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/oas30',
] as const;

export const OGC_FILTER_CONFORMANCE = [
  'http://www.opengis.net/spec/ogcapi-features-3/1.0/conf/queryables',
  'http://www.opengis.net/spec/ogcapi-features-3/1.0/conf/queryables-query-parameters',
  'http://www.opengis.net/spec/ogcapi-features-3/1.0/conf/filter',
  'http://www.opengis.net/spec/ogcapi-features-3/1.0/conf/features-filter',
  'http://www.opengis.net/spec/cql2/1.0/conf/cql2-json',
  'http://www.opengis.net/spec/cql2/1.0/conf/basic-cql2',
  'http://www.opengis.net/spec/cql2/1.0/conf/basic-spatial-functions',
] as const;

/** The conformance classes a service declares: Part 1 always, Part 3 and CQL2 when its items query is in cql2 mode. */
export function ogcConformance(items: OgcQueryRoles): string[] {
  return [...OGC_CORE_CONFORMANCE, ...(items.filter ? OGC_FILTER_CONFORMANCE : [])];
}

/** The query parameters an `items` call takes. Any other answers 400. */
export function ogcItemsParameters(items: OgcQueryRoles): string[] {
  const names = ['f', 'limit'];
  if (items.bbox || items.filter) names.push('bbox');
  if (items.datetime) names.push('datetime');
  if (items.skipGeometry) names.push('skipGeometry');
  if (items.offset) names.push('offset');
  if (items.filter) names.push('filter', 'filter-lang', 'filter-crs');
  else if (items.queryables.length) names.push('filter', 'filter-lang');
  if (items.cursor) names.push('cursor');
  names.push(...items.queryables);
  return names;
}

type OpenApiParameter = Record<string, unknown>;

const QUERYABLE_SCHEMA: Record<OgcQueryableType, Record<string, unknown>> = {
  string: { type: 'string' },
  uri: { type: 'string', format: 'uri' },
  number: { type: 'number' },
  integer: { type: 'integer' },
  boolean: { type: 'boolean' },
  date: { type: 'string', format: 'date' },
  'date-time': { type: 'string', format: 'date-time' },
};

const JSON_RESPONSE = (description: string) => ({
  description,
  content: { 'application/json': { schema: { type: 'object' } } },
});
const GEOJSON_RESPONSE = (description: string) => ({
  description,
  content: { 'application/geo+json': { schema: { type: 'object' } } },
});
const ERROR_RESPONSES = {
  '400': JSON_RESPONSE('The request is not valid.'),
  '404': JSON_RESPONSE('Not found.'),
};

/**
 * The service's API document: OpenAPI 3.0.3, as the `oas30` class requires.
 * The collections come from the data, so the collection paths take
 * `{collectionId}`, and `items` lists the parameters of the items query.
 */
export function ogcOpenApiDocument(options: {
  title: string;
  description?: string | null;
  /** The service's absolute URL, `…/ogc/{path}`. */
  serviceUrl: string;
  items: OgcQueryRoles;
  queryables: Record<string, OgcQueryable>;
  pageSize: { default: number; max: number };
}): Record<string, unknown> {
  const { title, description, serviceUrl, items, queryables, pageSize } = options;
  const form = { style: 'form', explode: false };
  const parameters: Record<string, OpenApiParameter> = {
    f: { name: 'f', in: 'query', required: false, schema: { type: 'string', enum: ['json', 'geojson'] }, ...form },
    limit: {
      name: 'limit',
      in: 'query',
      required: false,
      schema: { type: 'integer', minimum: 1, maximum: pageSize.max, default: pageSize.default },
      ...form,
    },
    bbox: { name: 'bbox', in: 'query', required: false, schema: { type: 'array', minItems: 4, maxItems: 6, items: { type: 'number' } }, ...form },
    datetime: { name: 'datetime', in: 'query', required: false, schema: { type: 'string' }, ...form },
    offset: { name: 'offset', in: 'query', required: false, schema: { type: 'integer', minimum: 0, default: 0 }, ...form },
    cursor: { name: 'cursor', in: 'query', required: false, schema: { type: 'string' }, ...form },
    skipGeometry: { name: 'skipGeometry', in: 'query', required: false, schema: { type: 'boolean', default: false }, ...form },
    filter: { name: 'filter', in: 'query', required: false, schema: { type: 'string' }, ...form },
    'filter-lang': { name: 'filter-lang', in: 'query', required: false, schema: { type: 'string', enum: ['cql2-json'], default: 'cql2-json' }, ...form },
    'filter-crs': { name: 'filter-crs', in: 'query', required: false, schema: { type: 'string', format: 'uri', enum: [CRS84_URI] }, ...form },
    collectionId: { name: 'collectionId', in: 'path', required: true, schema: { type: 'string' } },
    featureId: { name: 'featureId', in: 'path', required: true, schema: { type: 'string' } },
  };
  const ref = (name: string) => ({ $ref: `#/components/parameters/${name}` });
  const itemParams = ogcItemsParameters(items).map(name =>
    parameters[name]
      ? ref(name)
      : { name, in: 'query', required: false, schema: QUERYABLE_SCHEMA[queryables[name]?.type ?? 'string'], ...form },
  );
  return {
    openapi: '3.0.3',
    info: { title, version: '1.0.0', ...(description ? { description } : {}) },
    servers: [{ url: serviceUrl }],
    paths: {
      '/': { get: { operationId: 'getLandingPage', summary: 'Landing page', responses: { '200': JSON_RESPONSE('The landing page.') } } },
      '/conformance': {
        get: { operationId: 'getConformance', summary: 'Conformance classes', responses: { '200': JSON_RESPONSE('The conformance classes.') } },
      },
      '/api': {
        get: {
          operationId: 'getApi',
          summary: 'This document',
          responses: { '200': { description: 'The API document.', content: { 'application/vnd.oai.openapi+json;version=3.0': { schema: { type: 'object' } } } } },
        },
      },
      '/collections': {
        get: { operationId: 'getCollections', summary: 'Collections', responses: { '200': JSON_RESPONSE('The collections.') } },
      },
      '/collections/{collectionId}': {
        get: { operationId: 'describeCollection', summary: 'A collection', parameters: [ref('collectionId')], responses: { '200': JSON_RESPONSE('The collection.'), ...ERROR_RESPONSES } },
      },
      '/collections/{collectionId}/queryables': {
        get: {
          operationId: 'getQueryables',
          summary: 'Queryables',
          parameters: [ref('collectionId')],
          responses: { '200': { description: 'The queryables.', content: { 'application/schema+json': { schema: { type: 'object' } } } }, ...ERROR_RESPONSES },
        },
      },
      '/collections/{collectionId}/items': {
        get: { operationId: 'getFeatures', summary: 'Features', parameters: [ref('collectionId'), ...itemParams], responses: { '200': GEOJSON_RESPONSE('The features.'), ...ERROR_RESPONSES } },
      },
      '/collections/{collectionId}/items/{featureId}': {
        get: {
          operationId: 'getFeature',
          summary: 'One feature',
          parameters: [ref('collectionId'), ref('featureId'), ref('f')],
          responses: { '200': GEOJSON_RESPONSE('The feature.'), ...ERROR_RESPONSES },
        },
      },
    },
    components: { parameters },
  };
}

/** One row of the collections or collection query, by variable name, as plain values. */
export type OgcCollectionRow = Record<string, string | undefined>;

/** The collection document's body, without its links, from its row. */
export function ogcCollectionBody(row: OgcCollectionRow): Record<string, unknown> {
  const id = row.collectionId ?? '';
  const body: Record<string, unknown> = {
    id,
    title: row.title ?? id,
    ...(row.description ? { description: row.description } : {}),
    itemType: 'feature',
    crs: [CRS84_URI],
  };
  const extent: Record<string, unknown> = {};
  const box = BBOX.map(name => Number(row[name]));
  if (BBOX.every(name => row[name] !== undefined) && box.every(Number.isFinite)) extent.spatial = { bbox: [box], crs: CRS84_URI };
  if (row.datetimeStart !== undefined || row.datetimeEnd !== undefined) {
    extent.temporal = { interval: [[row.datetimeStart ?? null, row.datetimeEnd ?? null]], trs: 'http://www.opengis.net/def/uom/ISO-8601/0/Gregorian' };
  }
  if (Object.keys(extent).length) body.extent = extent;
  return body;
}

/** A queryable's JSON Schema. A `uri` is a string with format `uri` (OGC 19-079r2, Recommendation 1 C). */
export function queryableSchema(queryable: OgcQueryable): Record<string, unknown> {
  return {
    ...QUERYABLE_SCHEMA[queryable.type],
    ...(queryable.title ? { title: queryable.title } : {}),
    ...(queryable.values?.length ? { enum: queryable.values } : {}),
  };
}

/**
 * The queryables from the rows of the queryables query: one row per
 * queryable, or one per value of it. Only the queryables of the items query
 * count. A queryable that no row lists is a string with no `enum`.
 */
export function ogcQueryablesFromRows(rows: OgcCollectionRow[], names: string[]): Record<string, OgcQueryable> {
  const found: Record<string, OgcQueryable> = Object.fromEntries(names.map(name => [name, { type: 'string' as OgcQueryableType }]));
  for (const row of rows) {
    const name = row.property;
    const queryable = name === undefined ? undefined : found[name];
    if (!queryable) continue;
    if (row.type && (OGC_QUERYABLE_TYPES as readonly string[]).includes(row.type)) queryable.type = row.type as OgcQueryableType;
    if (row.title) queryable.title = row.title;
    if (row.value !== undefined) (queryable.values ??= []).push(row.value);
  }
  for (const queryable of Object.values(found)) {
    if (!queryable.values) continue;
    const typed: unknown[] = [];
    for (const raw of queryable.values) {
      try {
        const value = parseQueryableValue('value', queryable.type, String(raw));
        if (!typed.includes(value)) typed.push(value);
      } catch {
        // A value of another type is left out of the enum.
      }
    }
    queryable.values = typed;
  }
  return found;
}

/** A queryable's value from the query string, parsed by its type. */
export function parseQueryableValue(name: string, type: OgcQueryableType, raw: string): string | number | boolean {
  switch (type) {
    case 'number': {
      const value = Number(raw);
      if (raw.trim() === '' || !Number.isFinite(value)) throw new OgcRequestError(`${name} must be a number`);
      return value;
    }
    case 'integer':
      if (!/^[-+]?\d+$/.test(raw.trim())) throw new OgcRequestError(`${name} must be a whole number`);
      return Number(raw);
    case 'boolean':
      return parseBoolean(name, raw);
    case 'date':
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) throw new OgcRequestError(`${name} must be a date, YYYY-MM-DD`);
      return raw.trim();
    case 'date-time':
      return parseDatetime(raw).start ?? raw;
    case 'uri':
      if (!ABSOLUTE_IRI.test(raw)) throw new OgcRequestError(`${name} must be an absolute IRI`);
      return raw;
    default:
      return raw;
  }
}

// ----------------------------------------------------------------- JSON-LD --

/** One JSON-LD term: the IRI of the predicate a property came from, and how its value reads. */
export type OgcContextTerm = { '@id': string; '@type'?: string; '@language'?: string };

const LANGUAGE_TAG = /^[A-Za-z]{1,8}(-[A-Za-z0-9]{1,8})*$/;
const XSD = 'http://www.w3.org/2001/XMLSchema#';

/** The GeoJSON-LD vocabulary (https://geojson.org/geojson-ld/). */
export const GEOJSON_LD_VOCAB = 'https://purl.org/geojson/vocab#';

/**
 * Check a service's JSON-LD context against the properties the items query
 * returns. Each term has an absolute `@id`, and at most one of `@type` (`@id`
 * or an absolute datatype IRI) and `@language`. No other JSON-LD keyword is
 * allowed, so a term cannot change how the rest of the served context reads.
 */
export function checkOgcContext(context: unknown, properties: string[]): string | null {
  if (context === undefined || context === null) return null;
  if (!isObject(context)) return 'jsonLdContext must be an object of property name to term';
  const known = new Set(properties);
  for (const [name, term] of Object.entries(context)) {
    if (name.startsWith('@')) return `jsonLdContext: "${name}" is not allowed; give one term per property`;
    if (!known.has(name)) return `jsonLdContext.${name}: the items query returns no property "${name}"`;
    if (!isObject(term)) return `jsonLdContext.${name} must be { "@id": … }`;
    for (const key of Object.keys(term)) {
      if (!['@id', '@type', '@language'].includes(key)) return `jsonLdContext.${name}: "${key}" is not allowed; use @id, @type or @language`;
    }
    const id = term['@id'];
    if (typeof id !== 'string' || !ABSOLUTE_IRI.test(id)) return `jsonLdContext.${name}.@id must be an absolute IRI`;
    const type = term['@type'];
    const language = term['@language'];
    if (type !== undefined && language !== undefined) return `jsonLdContext.${name}: give @type or @language, not both`;
    if (type !== undefined && (typeof type !== 'string' || (type !== '@id' && !ABSOLUTE_IRI.test(type)))) {
      return `jsonLdContext.${name}.@type must be "@id" or an absolute datatype IRI`;
    }
    if (language !== undefined && (typeof language !== 'string' || !LANGUAGE_TAG.test(language))) {
      return `jsonLdContext.${name}.@language must be a language tag`;
    }
  }
  return null;
}

/** The properties whose values stay lexical strings, so that a datatype reads them exactly. */
export function ogcLexicalProperties(context: Record<string, OgcContextTerm> | null | undefined): string[] {
  if (!context) return [];
  return Object.entries(context)
    .filter(([, term]) => term['@type'] === `${XSD}decimal` || term['@type'] === `${XSD}float`)
    .map(([name]) => name);
}

/**
 * The JSON-LD context a service's GeoJSON is read with: GeoJSON-LD's terms
 * for the structure, properties nested in the feature, the geometry as one
 * JSON literal, OGC's paging keys dropped, and the service's own terms.
 */
export function ogcJsonLdContext(terms: Record<string, OgcContextTerm>): Record<string, unknown> {
  return {
    '@context': {
      '@version': 1.1,
      geojson: GEOJSON_LD_VOCAB,
      id: '@id',
      type: '@type',
      Feature: 'geojson:Feature',
      FeatureCollection: 'geojson:FeatureCollection',
      features: { '@id': 'geojson:features', '@container': '@set' },
      geometry: { '@id': 'geojson:geometry', '@type': '@json' },
      properties: '@nest',
      bbox: { '@id': 'geojson:bbox', '@container': '@list' },
      links: null,
      timeStamp: null,
      numberMatched: null,
      numberReturned: null,
      ...terms,
    },
  };
}
