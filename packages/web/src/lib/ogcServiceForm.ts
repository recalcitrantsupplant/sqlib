/**
 * An OGC service version as the service screen holds it, and the roles that
 * each query's reserved variable names give it.
 *
 * A service runs five queries, one for each OGC resource. The roles here are
 * for display: they follow `ogcQueryRoles` in `packages/tools/src/ogc.ts`, and
 * the server's check on save is the one that decides. See
 * `docs/proposals/ogc-services.md`.
 */
import type { OgcServiceVersion } from '@/composables/useApiClient';
import { normaliseBase, withBase } from './basePath';

export const OGC_SERVICE_PATH_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}(\/[a-z0-9][a-z0-9-]{0,62}){0,2}$/;
const RESERVED_SEGMENTS = ['collections', 'conformance', 'api', 'queryables', 'items'];

/** Whether a path can be a service path: one to three segments, none an OGC resource name. */
export function validServicePath(path: string): boolean {
  return OGC_SERVICE_PATH_PATTERN.test(path) && !path.split('/').some((segment) => RESERVED_SEGMENTS.includes(segment));
}

export const OGC_SLOTS = ['collections', 'collection', 'items', 'item', 'queryables'] as const;
export type OgcSlot = (typeof OGC_SLOTS)[number];

export const SLOT_FIELD: Record<OgcSlot, 'collectionsQuery' | 'collectionQuery' | 'itemsQuery' | 'itemQuery' | 'queryablesQuery'> = {
  collections: 'collectionsQuery',
  collection: 'collectionQuery',
  items: 'itemsQuery',
  item: 'itemQuery',
  queryables: 'queryablesQuery',
};

export const SLOT_LABEL: Record<OgcSlot, string> = {
  collections: 'Collections',
  collection: 'Collection',
  items: 'Items',
  item: 'Item',
  queryables: 'Queryables',
};

/** The OGC resource each slot answers, for its tooltip. */
export const SLOT_ROUTE: Record<OgcSlot, string> = {
  collections: '/collections',
  collection: '/collections/{collectionId}',
  items: '/collections/{collectionId}/items',
  item: '/collections/{collectionId}/items/{featureId}',
  queryables: '/collections/{collectionId}/queryables',
};

/** A service version's settings, as the screen edits them. An empty string is an empty slot. */
export interface ServiceConfig {
  collectionsQuery: string;
  collectionQuery: string;
  itemsQuery: string;
  itemQuery: string;
  queryablesQuery: string;
  backend: string;
  pageSize: number;
  pageSizeMax: number;
  jsonLdContext: ContextRow[];
}

export function emptyServiceConfig(): ServiceConfig {
  return {
    collectionsQuery: '',
    collectionQuery: '',
    itemsQuery: '',
    itemQuery: '',
    queryablesQuery: '',
    backend: '',
    pageSize: 10,
    pageSizeMax: 1000,
    jsonLdContext: [],
  };
}

/** How a JSON-LD term types its values: a plain literal, an IRI, a datatype or a language. */
export type ContextKind = 'literal' | 'iri' | 'datatype' | 'language';

export interface ContextRow {
  property: string;
  iri: string;
  kind: ContextKind;
  datatype: string;
  language: string;
}

type ContextTerm = { '@id': string; '@type'?: string; '@language'?: string };

export function configFromVersion(version: OgcServiceVersion | null | undefined): ServiceConfig {
  if (!version) return emptyServiceConfig();
  return {
    collectionsQuery: version.collectionsQuery,
    collectionQuery: version.collectionQuery,
    itemsQuery: version.itemsQuery,
    itemQuery: version.itemQuery,
    queryablesQuery: version.queryablesQuery ?? '',
    backend: version.backend,
    pageSize: version.pageSize,
    pageSizeMax: version.pageSizeMax,
    jsonLdContext: Object.entries(version.jsonLdContext ?? {}).map(([property, term]) => contextRow(property, term)),
  };
}

function contextRow(property: string, term: ContextTerm): ContextRow {
  const type = term['@type'];
  const kind: ContextKind = type === '@id' ? 'iri' : type ? 'datatype' : term['@language'] ? 'language' : 'literal';
  return { property, iri: term['@id'], kind, datatype: kind === 'datatype' ? type ?? '' : '', language: term['@language'] ?? '' };
}

/** The body of a new version, from the screen's settings. Empty optional fields are left out. */
export function versionBody(config: ServiceConfig): Record<string, unknown> {
  const context: Record<string, ContextTerm> = {};
  for (const row of config.jsonLdContext) {
    if (!row.property || !row.iri.trim()) continue;
    const term: ContextTerm = { '@id': row.iri.trim() };
    if (row.kind === 'iri') term['@type'] = '@id';
    if (row.kind === 'datatype' && row.datatype) term['@type'] = row.datatype;
    if (row.kind === 'language' && row.language.trim()) term['@language'] = row.language.trim();
    context[row.property] = term;
  }
  return {
    collectionsQuery: config.collectionsQuery,
    collectionQuery: config.collectionQuery,
    itemsQuery: config.itemsQuery,
    itemQuery: config.itemQuery,
    ...(config.queryablesQuery ? { queryablesQuery: config.queryablesQuery } : {}),
    backend: config.backend,
    pageSize: config.pageSize,
    pageSizeMax: config.pageSizeMax,
    ...(Object.keys(context).length ? { jsonLdContext: context } : {}),
  };
}

/* ------------------------------------------------------------------ roles */

/** What the role rules read of a query version. */
export interface QuerySignature {
  outputs: string[];
  valuesInputs: string[][];
  limitParameters: string[];
  offsetParameters: string[];
}

/** One chip on a query row: a role the query has, or a role the route needs and the query lacks. */
export interface RoleChip {
  label: string;
  /** `missing`: the route needs it and the query lacks it. */
  state: 'present' | 'missing';
  title: string;
}

const BBOX = ['minx', 'miny', 'maxx', 'maxy'];
const DATETIME = ['datetimeStart', 'datetimeEnd'];
const RESERVED_INPUTS = new Set(['collectionId', 'featureId', 'skipGeometry', 'filter', 'cursor', ...BBOX, ...DATETIME]);
const ENTITY_OUTPUTS = new Set(['featureId', 'feature', 'geometry', 'numberMatched', 'nextCursor']);

/** The single-variable `VALUES` clauses of a query that are queryables of the items query. */
export function queryablesOf(signature: QuerySignature): string[] {
  return signature.valuesInputs
    .filter((table) => table.length === 1 && !RESERVED_INPUTS.has(table[0]!))
    .map((table) => table[0]!);
}

/** The output columns of an items or item query that are feature properties. */
export function propertiesOf(signature: QuerySignature): string[] {
  return signature.outputs.filter((name) => !ENTITY_OUTPUTS.has(name) && !RESERVED_INPUTS.has(name));
}

/** The chips of a query in a slot, in a fixed order. */
export function roleChips(slot: OgcSlot, signature: QuerySignature): RoleChip[] {
  const outputs = new Set(signature.outputs);
  const single = new Set(signature.valuesInputs.filter((table) => table.length === 1).map((table) => table[0]!));
  const together = (names: string[]) => signature.valuesInputs.some((table) => table.length === names.length && names.every((name) => table.includes(name)));
  const chips: RoleChip[] = [];
  const need = (label: string, has: boolean, title: string) => chips.push({ label, state: has ? 'present' : 'missing', title });
  const offer = (label: string, has: boolean, title: string) => {
    if (has) chips.push({ label, state: 'present', title });
  };
  switch (slot) {
    case 'collections':
    case 'collection':
      need('?collectionId', outputs.has('collectionId'), 'Returns ?collectionId');
      if (slot === 'collection') need('VALUES ?collectionId', single.has('collectionId'), 'VALUES ?collectionId { UNDEF }');
      offer('title', outputs.has('title'), 'Returns ?title');
      offer('extent', BBOX.every((name) => outputs.has(name)), 'Returns ?minx ?miny ?maxx ?maxy');
      offer('temporal', DATETIME.some((name) => outputs.has(name)), 'Returns ?datetimeStart ?datetimeEnd');
      break;
    case 'items':
    case 'item':
      need('?featureId', outputs.has('featureId'), 'Returns ?featureId');
      if (slot === 'item') need('VALUES ?featureId', single.has('featureId'), 'VALUES ?featureId { UNDEF }');
      offer('collection', single.has('collectionId'), 'VALUES ?collectionId { UNDEF }');
      offer('geometry', outputs.has('geometry'), 'Returns ?geometry');
      offer('IRI', outputs.has('feature'), 'Returns ?feature');
      if (slot === 'items') {
        offer('bbox', together(BBOX), 'VALUES (?minx ?miny ?maxx ?maxy)');
        offer('datetime', together(DATETIME), 'VALUES (?datetimeStart ?datetimeEnd)');
        offer('paging', signature.limitParameters.length === 1, 'LIMIT 0001');
        offer('offset', signature.offsetParameters.length === 1, 'OFFSET 0002');
        offer('skipGeometry', single.has('skipGeometry'), 'VALUES ?skipGeometry { UNDEF }');
        offer('cql2', single.has('filter'), 'VALUES ?filter { UNDEF }');
        offer('cursor', single.has('cursor'), 'VALUES ?cursor { UNDEF }');
        offer('numberMatched', outputs.has('numberMatched'), 'Returns ?numberMatched');
        for (const name of queryablesOf(signature)) chips.push({ label: name, state: 'present', title: `Queryable: VALUES ?${name} { UNDEF }` });
      }
      break;
    case 'queryables':
      need('?property', outputs.has('property'), 'Returns ?property');
      offer('type', outputs.has('type'), 'Returns ?type');
      offer('title', outputs.has('title'), 'Returns ?title');
      offer('enum', outputs.has('value'), 'Returns ?value');
      offer('collection', single.has('collectionId'), 'VALUES ?collectionId { UNDEF }');
      break;
  }
  return chips;
}

/* --------------------------------------------------------- reserved names */

/** One reserved name of a slot, as the Configuration tab lists it. */
export interface ReservedRow {
  /** As written in the query: `?title`, `?minx ?miny ?maxx ?maxy`, `LIMIT 0001`. */
  label: string;
  direction: 'input' | 'output';
  required: boolean;
  /** Whether the query declares (input) or returns (output) it. */
  present: boolean;
  /** The 1-based line of the query that declares or binds it, when found. */
  line: number | null;
  /** One sentence on what the name does. */
  meaning: string;
  /** For an optional input, what happens when the query leaves it out. */
  ifAbsent: string | null;
}

interface ReservedSpec {
  names: string[];
  direction: 'input' | 'output';
  required?: boolean;
  meaning: string;
  ifAbsent?: string;
  /** For LIMIT and OFFSET, which are not variables. */
  keyword?: 'LIMIT' | 'OFFSET';
}

const PATH_COLLECTION = 'The {collectionId} of the request path.';
const RESERVED: Record<OgcSlot, ReservedSpec[]> = {
  collections: [
    { names: ['collectionId'], direction: 'output', required: true, meaning: "The collection's id, used in its URL." },
    { names: ['title'], direction: 'output', meaning: "The collection's title." },
    { names: ['description'], direction: 'output', meaning: "The collection's description." },
    { names: BBOX, direction: 'output', meaning: "The collection's spatial extent: a WGS 84 bounding box, in longitude and latitude." },
    { names: DATETIME, direction: 'output', meaning: "The collection's temporal extent: its first and last date or time." },
  ],
  collection: [
    { names: ['collectionId'], direction: 'input', required: true, meaning: PATH_COLLECTION },
    { names: ['collectionId'], direction: 'output', required: true, meaning: "The collection's id, used in its URL." },
    { names: ['title'], direction: 'output', meaning: "The collection's title." },
    { names: ['description'], direction: 'output', meaning: "The collection's description." },
    { names: BBOX, direction: 'output', meaning: "The collection's spatial extent: a WGS 84 bounding box, in longitude and latitude." },
    { names: DATETIME, direction: 'output', meaning: "The collection's temporal extent: its first and last date or time." },
  ],
  items: [
    { names: ['collectionId'], direction: 'input', meaning: PATH_COLLECTION, ifAbsent: 'Without it, every collection serves the same features.' },
    { names: BBOX, direction: 'input', meaning: 'The bbox parameter of the request.' },
    { names: DATETIME, direction: 'input', meaning: 'The datetime parameter of the request: the start and end of the interval.' },
    { names: ['1'], keyword: 'LIMIT', direction: 'input', meaning: 'The limit parameter of the request, plus one to find the next page.' },
    { names: ['2'], keyword: 'OFFSET', direction: 'input', meaning: 'Where the page starts, for paging by offset.' },
    { names: ['skipGeometry'], direction: 'input', meaning: 'true when the request asks for features without their geometry.' },
    { names: ['filter'], direction: 'input', meaning: 'The CQL2 filter of the request, passed to the query as text.' },
    { names: ['cursor'], direction: 'input', meaning: 'Where the page starts, for paging by cursor with a CQL2 filter.' },
    { names: ['featureId'], direction: 'output', required: true, meaning: "The feature's id, used in its URL." },
    { names: ['feature'], direction: 'output', meaning: "The feature's IRI, written as its GeoJSON id." },
    { names: ['geometry'], direction: 'output', meaning: "The feature's geometry, as a WKT or GeoJSON literal." },
    { names: ['numberMatched'], direction: 'output', meaning: 'How many features match the request, in every row.' },
    { names: ['nextCursor'], direction: 'output', meaning: 'Where the next page starts, for paging by cursor.' },
  ],
  item: [
    { names: ['featureId'], direction: 'input', required: true, meaning: 'The {featureId} of the request path.' },
    { names: ['collectionId'], direction: 'input', meaning: PATH_COLLECTION, ifAbsent: 'Without it, a feature id finds the feature in every collection.' },
    { names: ['featureId'], direction: 'output', required: true, meaning: "The feature's id, used in its URL." },
    { names: ['feature'], direction: 'output', meaning: "The feature's IRI, written as its GeoJSON id." },
    { names: ['geometry'], direction: 'output', meaning: "The feature's geometry, as a WKT or GeoJSON literal." },
  ],
  queryables: [
    { names: ['collectionId'], direction: 'input', meaning: PATH_COLLECTION, ifAbsent: 'Without it, every collection lists the same queryables.' },
    { names: ['property'], direction: 'output', required: true, meaning: 'The name of a queryable: a VALUES variable of the items query.' },
    { names: ['type'], direction: 'output', meaning: "The queryable's JSON Schema type, such as string or integer." },
    { names: ['title'], direction: 'output', meaning: "The queryable's title." },
    { names: ['value'], direction: 'output', meaning: 'One allowed value. Several rows give the queryable an enum.' },
  ],
};

const escapeName = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The 1-based line of the first line that matches, or null. */
function firstLine(lines: string[], pattern: RegExp): number | null {
  const index = lines.findIndex((line) => pattern.test(line.replace(/#.*$/, '')));
  return index < 0 ? null : index + 1;
}

/** Where a query declares a VALUES input. */
export function inputLine(queryText: string, name: string): number | null {
  return firstLine(queryText.split('\n'), new RegExp(`\\bVALUES\\b[^{]*\\?${escapeName(name)}\\b`, 'i'));
}

/** Where a query binds an output: its `AS ?name`, else the SELECT line that names it, else its first use. */
export function outputLine(queryText: string, name: string): number | null {
  const lines = queryText.split('\n');
  const variable = `\\?${escapeName(name)}\\b`;
  return firstLine(lines, new RegExp(`\\bSELECT\\b.*${variable}`, 'i'))
    ?? firstLine(lines, new RegExp(`\\bAS\\s+${variable}`, 'i'))
    ?? firstLine(lines, new RegExp(variable));
}

/** The reserved names of a slot, inputs first, each required one before the optional ones. */
export function reservedRows(slot: OgcSlot, signature: QuerySignature, queryText: string): ReservedRow[] {
  const outputs = new Set(signature.outputs);
  const tableOf = (names: string[]) => signature.valuesInputs.find((table) => table.length === names.length && names.every((name) => table.includes(name)));
  const rows = RESERVED[slot].map((spec): ReservedRow => {
    const label = spec.keyword ? `${spec.keyword} 000${spec.names[0]}` : spec.names.map((name) => `?${name}`).join(' ');
    let present: boolean;
    let line: number | null = null;
    if (spec.keyword) {
      const params = spec.keyword === 'LIMIT' ? signature.limitParameters : signature.offsetParameters;
      present = params.includes(spec.names[0]!);
      if (present) line = firstLine(queryText.split('\n'), new RegExp(`\\b${spec.keyword}\\s+0+${spec.names[0]}\\b`, 'i'));
    } else if (spec.direction === 'input') {
      present = Boolean(tableOf(spec.names));
      if (present) line = inputLine(queryText, spec.names[0]!);
    } else {
      present = spec.names === DATETIME ? spec.names.some((name) => outputs.has(name)) : spec.names.every((name) => outputs.has(name));
      if (present) line = outputLine(queryText, spec.names.find((name) => outputs.has(name))!);
    }
    return { label, direction: spec.direction, required: Boolean(spec.required), present, line, meaning: spec.meaning, ifAbsent: spec.ifAbsent ?? null };
  });
  const rank = (row: ReservedRow) => (row.direction === 'input' ? 0 : 2) + (row.required ? 0 : 1);
  return rows.map((row, index) => ({ row, index })).sort((a, b) => rank(a.row) - rank(b.row) || a.index - b.index).map(({ row }) => row);
}

/* ------------------------------------------------------------------- URLs */

/** Where a service is served: `{API base}/ogc/{path}`. */
export function ogcServiceUrl(apiBaseUrl: string, path: string): string {
  return `${apiBaseUrl.replace(/\/+$/, '')}/ogc/${path}`;
}

/**
 * The browser demo's map page for a service, or null where there is none.
 *
 * Only the browser demo build ships the page, at `map/` beside the app, and it
 * sets `mapBundled`. Its API runs in the browser: the API base is
 * `{app base}api` once the Worker is installed
 * (`plugins/runtime-config.client.ts`), and `browser` before.
 */
export function ogcMapUrl(
  options: { apiBaseUrl: string; appBase: string | undefined; origin: string; mapBundled: boolean },
  path: string,
): string | null {
  if (!options.mapBundled) return null;
  const base = normaliseBase(options.appBase);
  const browserBase = `${options.origin}${withBase('/api', base)}`;
  const api = options.apiBaseUrl.replace(/\/+$/, '');
  if (api !== 'browser' && api !== browserBase) return null;
  return `${withBase('/map/', base)}?service=${encodeURIComponent(path)}`;
}

/** The required slots a configuration leaves empty, by label. */
export function emptySlots(config: ServiceConfig): string[] {
  return OGC_SLOTS.filter((slot) => slot !== 'queryables' && !config[SLOT_FIELD[slot]]).map((slot) => SLOT_LABEL[slot]);
}
