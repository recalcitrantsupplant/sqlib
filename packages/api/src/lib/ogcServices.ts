/**
 * OGC services as the routes serve them: each service's live version,
 * resolved to its five query versions, the roles their reserved variable
 * names give, and the backend they run on. The save check
 * (`OgcServiceVersionWriter`) and the routes (`server/ogcRoutes.ts`) use the
 * same resolution, so a saved version is a version the routes can serve.
 * See `docs/proposals/ogc-services.md`.
 */
import {
  OGC_MAX_PAGE_SIZE,
  OGC_QUERY_SLOTS,
  checkOgcContext,
  checkOgcServicePath,
  ogcQueryRoles,
  type DetectedInputs,
  type OgcContextTerm,
  type OgcQueryRoles,
  type OgcQueryShape,
  type OgcQuerySlot,
  type PublishedToolSpec,
  type ToolParamSpec,
} from '@sparql-query-lib/tools';
import { getCacheCoordinator } from './CacheCoordinatorProvider.js';
import { SparqlQueryParser } from './parser.js';
import { backendExists, closedSlots, queryVersionInputs } from './publishedTools.js';
import { QueryTypeIri } from '../constants/queryTypes.js';
import type { PersistedQuery } from '../persistence/schemas/QuerySchema.js';
import type { PersistedQueryVersion } from '../persistence/schemas/QueryVersionSchema.js';
import type { PersistedOgcService } from '../persistence/schemas/OgcServiceSchema.js';
import type { PersistedOgcServiceVersion } from '../persistence/schemas/OgcServiceVersionSchema.js';

export const OGC_DEFAULT_PAGE_SIZE = 10;
export const OGC_DEFAULT_PAGE_SIZE_MAX = 1000;

/** The version field of each slot. */
export const OGC_SLOT_FIELDS: Record<OgcQuerySlot, 'collectionsQuery' | 'collectionQuery' | 'itemsQuery' | 'itemQuery' | 'queryablesQuery'> = {
  collections: 'collectionsQuery',
  collection: 'collectionQuery',
  items: 'itemsQuery',
  item: 'itemQuery',
  queryables: 'queryablesQuery',
};

/** One query of a service, resolved. */
export type OgcSlotSpec = {
  slot: OgcQuerySlot;
  queryId: string;
  queryName: string;
  libraryId: string;
  versionId: string;
  version: number;
  inputs: DetectedInputs;
  roles: OgcQueryRoles;
};

/** A service's live version, as the routes serve it. */
export type OgcServiceSpec = {
  serviceId: string;
  path: string;
  title: string;
  description?: string | null;
  versionId: string;
  version: number;
  backendId: string;
  pageSize: number;
  pageSizeMax: number;
  context: Record<string, OgcContextTerm> | null;
  slots: Record<Exclude<OgcQuerySlot, 'queryables'>, OgcSlotSpec> & { queryables?: OgcSlotSpec };
};

/** The fields of a service version that the check reads. */
export type OgcServiceVersionFields = Pick<
  PersistedOgcServiceVersion,
  'collectionsQuery' | 'collectionQuery' | 'itemsQuery' | 'itemQuery' | 'queryablesQuery' | 'backend' | 'pageSize' | 'pageSizeMax' | 'jsonLdContext'
>;

const parser = new SparqlQueryParser();

function get<T>(id: unknown): T | null {
  return typeof id === 'string' && id ? (getCacheCoordinator().get(id) as T | null) : null;
}

function libraryOf(entity: { isPartOf?: unknown }): string | null {
  const parents = Array.isArray(entity.isPartOf) ? entity.isPartOf : [entity.isPartOf];
  return parents.find((id): id is string => get<{ '@type'?: string }>(id)?.['@type'] === 'Library') ?? null;
}

/** What the role rules read of a query version: its inputs, its projection, and whether it is a SELECT. */
export function ogcQueryShape(version: PersistedQueryVersion): OgcQueryShape {
  let outputs: string[] = [];
  try {
    outputs = parser.detectQueryOutputs(version.queryString) ?? [];
  } catch {
    // A text that does not parse has no outputs, and the role rules report the missing ones.
  }
  return { inputs: queryVersionInputs(version), outputs, isSelect: version.queryType === QueryTypeIri.select };
}

/** One slot's query version, resolved and checked. A string is the reason it cannot serve. */
export function resolveOgcSlot(slot: OgcQuerySlot, versionId: unknown): OgcSlotSpec | string[] {
  const field = OGC_SLOT_FIELDS[slot];
  const version = get<PersistedQueryVersion>(versionId);
  if (!version || version['@type'] !== 'QueryVersion') return [`${field}: ${String(versionId)} is not a query version.`];
  const query = get<PersistedQuery>(version.isPartOf);
  const libraryId = query ? libraryOf(query) : null;
  if (!query || !libraryId) return [`${field}: the query of ${version.$id} is not in a library.`];
  const label = `${field} ("${query.name}" v${version.version})`;
  const { roles, problems } = ogcQueryRoles(slot, ogcQueryShape(version));
  const closed = closedSlots(version);
  if (closed.length) {
    problems.push(`${closed.map(name => `?${name}`).join(', ')} must run open; set whenEmpty to neither "require" nor "propagateEmpty"`);
  }
  if (problems.length) return problems.map(problem => `${label}: ${problem}.`);
  return { slot, queryId: query.$id, queryName: query.name, libraryId, versionId: version.$id, version: version.version, inputs: queryVersionInputs(version), roles };
}

/** Every problem of a service version, by field. None means the routes can serve it. */
export function ogcServiceVersionProblems(fields: OgcServiceVersionFields): { problems: string[]; slots: Partial<Record<OgcQuerySlot, OgcSlotSpec>> } {
  const problems: string[] = [];
  const slots: Partial<Record<OgcQuerySlot, OgcSlotSpec>> = {};
  for (const slot of OGC_QUERY_SLOTS) {
    const versionId = fields[OGC_SLOT_FIELDS[slot]];
    if (versionId === undefined || versionId === null || versionId === '') {
      if (slot !== 'queryables') problems.push(`${OGC_SLOT_FIELDS[slot]}: is required.`);
      continue;
    }
    const resolved = resolveOgcSlot(slot, versionId);
    if (Array.isArray(resolved)) problems.push(...resolved);
    else slots[slot] = resolved;
  }
  if (typeof fields.backend !== 'string' || !backendExists(fields.backend)) problems.push(`backend: ${String(fields.backend)} is not a backend.`);
  const { pageSize, pageSizeMax } = fields;
  if (!Number.isInteger(pageSizeMax) || pageSizeMax < 1 || pageSizeMax > OGC_MAX_PAGE_SIZE) {
    problems.push(`pageSizeMax: must be a whole number from 1 to ${OGC_MAX_PAGE_SIZE}.`);
  } else if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > pageSizeMax) {
    problems.push(`pageSize: must be a whole number from 1 to pageSizeMax (${pageSizeMax}).`);
  }
  if (slots.items) {
    const contextProblem = checkOgcContext(fields.jsonLdContext, [...new Set([...slots.items.roles.properties, ...(slots.item?.roles.properties ?? [])])]);
    if (contextProblem) problems.push(`${contextProblem}.`);
  }
  return { problems, slots };
}

/** The problem with a service's path, or with a clash with another service's path. */
export function ogcServicePathProblem(path: unknown, serviceId: string | null): { status: 400 | 409; message: string } | null {
  const problem = checkOgcServicePath(path);
  if (problem) return { status: 400, message: problem };
  const holder = (getCacheCoordinator().list('OgcService') as PersistedOgcService[]).find(other => other.path === path && other.$id !== serviceId);
  return holder ? { status: 409, message: `path: "${String(path)}" is already the path of the OGC service "${holder.name}".` } : null;
}

/** One service's live version resolved, or its problems. */
export function resolveOgcService(service: PersistedOgcService): OgcServiceSpec | string[] {
  const version = get<PersistedOgcServiceVersion>(service.currentVersion);
  if (!version) return ['The service has no version.'];
  const { problems, slots } = ogcServiceVersionProblems(version);
  if (problems.length) return problems.map(problem => `v${version.version}: ${problem}`);
  return {
    serviceId: service.$id,
    path: service.path,
    title: service.name,
    description: service.description,
    versionId: version.$id,
    version: version.version,
    backendId: version.backend,
    pageSize: version.pageSize,
    pageSizeMax: version.pageSizeMax,
    context: version.jsonLdContext && Object.keys(version.jsonLdContext).length ? version.jsonLdContext : null,
    slots: slots as OgcServiceSpec['slots'],
  };
}

export type OgcServiceMap = {
  /** The services by path. */
  byPath: Map<string, OgcServiceSpec>;
  /** The problems of each service that is not served, by service id. */
  problems: Map<string, string[]>;
  /** The paths of the services that are not served, with their problems. Their routes answer 503. */
  broken: Map<string, string[]>;
};

/** Every service in the store that can be served, by path. */
export function collectOgcServices(): OgcServiceMap {
  const byPath = new Map<string, OgcServiceSpec>();
  const problems = new Map<string, string[]>();
  const broken = new Map<string, string[]>();
  const services = (getCacheCoordinator().list('OgcService') as PersistedOgcService[]).slice().sort((a, b) => a.$id.localeCompare(b.$id));
  for (const service of services) {
    const resolved = resolveOgcService(service);
    if (Array.isArray(resolved)) {
      problems.set(service.$id, resolved);
      if (typeof service.path === 'string' && !broken.has(service.path)) broken.set(service.path, resolved);
      continue;
    }
    const holder = byPath.get(resolved.path);
    if (holder) {
      problems.set(service.$id, [`path: "${resolved.path}" is already the path of the OGC service "${holder.title}".`]);
      continue;
    }
    byPath.set(resolved.path, resolved);
  }
  for (const path of byPath.keys()) broken.delete(path);
  return { byPath, problems, broken };
}

let current: OgcServiceMap | null = null;
let subscribed = false;

/**
 * The services as served. A write to the store marks them stale, and the
 * next caller collects them again, so a saved service or a new backend is
 * served with no restart. A caller keeps the map it was given.
 */
export function currentOgcServices(): OgcServiceMap {
  if (!subscribed) {
    subscribed = true;
    getCacheCoordinator().onWrite?.(() => {
      current = null;
    });
  }
  current ??= collectOgcServices();
  return current;
}

/** Forget the served services, for tests that start more than one server. */
export function resetOgcServices(): void {
  current = null;
  subscribed = false;
}

/** Whether `/execute` on this target runs a query of a served OGC service. */
export function isOgcServiceTarget(targetId: unknown): boolean {
  if (typeof targetId !== 'string') return false;
  for (const service of currentOgcServices().byPath.values()) {
    if (Object.values(service.slots).some(slot => slot?.versionId === targetId)) return true;
  }
  return false;
}

/** The tool spec that `buildPublishedExecuteBody` fills for one slot of a service. */
export function ogcSlotTool(service: OgcServiceSpec, slot: OgcSlotSpec, params: Record<string, ToolParamSpec>): PublishedToolSpec {
  return {
    slug: service.path,
    libraryId: slot.libraryId,
    name: `ogc-${slot.slot}`,
    description: `${service.title}: ${slot.slot}`,
    targetId: slot.versionId,
    targetKind: 'query',
    readOnly: true,
    params,
    inputs: slot.inputs,
    defaultBackendId: service.backendId,
  };
}
