/**
 * Writes OGC service versions: the five query versions, the backend and the
 * page sizes, checked and frozen.
 *
 * The check is the resolution the OGC routes serve with
 * (`ogcServiceVersionProblems`): each pinned version is a SELECT whose
 * reserved variable names follow the rules of its slot, the backend exists,
 * and the JSON-LD terms name properties the items query returns. A version
 * is refused with every problem, so a saved version is one the routes serve.
 * See `docs/proposals/ogc-services.md`.
 */
import type { OgcContextTerm } from '@sparql-query-lib/tools';
import { mintId } from './id.js';
import { getCacheCoordinator } from './CacheCoordinatorProvider.js';
import { allocateVersion, setCurrentVersion } from './versionNumbering.js';
import { toPersisted } from '../persistence/utils/id-adapter.js';
import { ValidationError } from './validationError.js';
import { OGC_DEFAULT_PAGE_SIZE, OGC_DEFAULT_PAGE_SIZE_MAX, ogcServiceVersionProblems, type OgcServiceVersionFields } from './ogcServices.js';
import type { PersistedOgcService } from '../persistence/schemas/OgcServiceSchema.js';
import type { PersistedOgcServiceVersion } from '../persistence/schemas/OgcServiceVersionSchema.js';

export interface CreateOgcServiceVersionInput {
  collectionsQuery: string;
  collectionQuery: string;
  itemsQuery: string;
  itemQuery: string;
  queryablesQuery?: string | null;
  backend: string;
  pageSize?: number;
  pageSizeMax?: number;
  jsonLdContext?: Record<string, OgcContextTerm> | null;
  comment?: string | null;
}

/** The stored fields of a version from a body, with the default page sizes. Throws a `ValidationError` listing every problem. */
export function checkOgcServiceVersion(body: CreateOgcServiceVersionInput): OgcServiceVersionFields {
  const fields: OgcServiceVersionFields = {
    collectionsQuery: body.collectionsQuery,
    collectionQuery: body.collectionQuery,
    itemsQuery: body.itemsQuery,
    itemQuery: body.itemQuery,
    queryablesQuery: body.queryablesQuery || null,
    backend: body.backend,
    pageSize: body.pageSize ?? Math.min(OGC_DEFAULT_PAGE_SIZE, body.pageSizeMax ?? OGC_DEFAULT_PAGE_SIZE),
    pageSizeMax: body.pageSizeMax ?? Math.max(OGC_DEFAULT_PAGE_SIZE_MAX, body.pageSize ?? 0),
    jsonLdContext: body.jsonLdContext && Object.keys(body.jsonLdContext).length ? body.jsonLdContext : null,
  };
  const { problems } = ogcServiceVersionProblems(fields);
  if (problems.length) throw new ValidationError(problems.join(' '));
  return fields;
}

/** Create the next version and point the service at it, under the parent's version lock. */
export async function createOgcServiceVersion(
  service: PersistedOgcService,
  body: CreateOgcServiceVersionInput,
): Promise<PersistedOgcServiceVersion> {
  const fields = checkOgcServiceVersion(body);
  return allocateVersion('OgcServiceVersion', service.$id, async (nextVersion) => {
    const versionId = mintId('ogcServiceVersion');
    const created = await getCacheCoordinator().create('OgcServiceVersion', toPersisted({
      $id: versionId,
      '@type': 'OgcServiceVersion',
      isPartOf: service.$id,
      version: nextVersion,
      immutable: true,
      ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null)),
      comment: body.comment ?? undefined,
    }));
    await setCurrentVersion('OgcService', service.$id, versionId);
    return created as PersistedOgcServiceVersion;
  });
}

/** Set a version's comment, the one thing about a saved version that may change. */
export async function annotateOgcServiceVersion(
  versionId: string,
  body: { comment?: string | null },
): Promise<PersistedOgcServiceVersion> {
  const cacheCoordinator = getCacheCoordinator();
  const current = cacheCoordinator.get(versionId) as PersistedOgcServiceVersion | null;
  if (!current || current['@type'] !== 'OgcServiceVersion') {
    throw new Error(`OgcServiceVersion ${versionId} not found`);
  }
  if (body.comment === undefined) return current;
  const updated = await cacheCoordinator.update('OgcServiceVersion', versionId, { comment: body.comment });
  if (!updated) throw new Error(`Failed to update OgcServiceVersion ${versionId}`);
  return updated as PersistedOgcServiceVersion;
}
