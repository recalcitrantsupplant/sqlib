/**
 * `/ogc-services` — OGC API Features services, each served at `/ogc/{path}`.
 *
 * The pointer + immutable version pattern every library entity uses: an
 * OgcService carries the name and the path, an OgcServiceVersion the five
 * query versions, the backend and the page sizes. A version is checked when
 * it is saved (`lib/OgcServiceVersionWriter.ts`), and the OGC routes serve
 * the new version at their next request (`server/ogcRoutes.ts`). Only
 * administrators create, change or delete a service, as for backends. See
 * `docs/proposals/ogc-services.md`.
 */
import type { FastifyInstance } from 'fastify';
import { registerVersionedEntityRoutes, type StoredEntity } from './versionedEntity.js';
import { createOgcServiceSchema, updateOgcServiceSchema } from '@sparql-query-lib/contracts/schema';
import { OGC_MAX_PAGE_SIZE } from '@sparql-query-lib/tools';
import { annotateOgcServiceVersion, createOgcServiceVersion, type CreateOgcServiceVersionInput } from '../lib/OgcServiceVersionWriter.js';
import { registerEntityAuthGuard } from '../auth/entityGuard.js';
import { requireAdmin } from '../auth/enforce.js';
import { RouteError } from './route-helpers.js';
import { collectOgcServices, ogcServicePathProblem } from '../lib/ogcServices.js';
import { OGC_JSON_LD_CONTEXT } from '../persistence/jsonShapes.js';
import { toRestApi } from '../persistence/utils/id-adapter.js';
import type { PersistedOgcService } from '../persistence/schemas/OgcServiceSchema.js';

export const ogcServiceResponseSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    description: { type: 'string', nullable: true },
    path: { type: 'string' },
    currentVersion: { type: 'string', nullable: true },
    currentVersionNumber: { type: 'integer', nullable: true },
    isPartOf: { type: 'array', items: { type: 'string' } },
    dateCreated: { type: 'string', format: 'date-time', nullable: true },
    dateModified: { type: 'string', format: 'date-time', nullable: true },
    createdBy: { type: 'string', nullable: true },
    modifiedBy: { type: 'string', nullable: true },
    /** Why the service is not served, one line each. Empty when it is served. */
    problems: { type: 'array', items: { type: 'string' } },
  },
  required: ['id', 'name', 'path', 'isPartOf'],
  additionalProperties: false,
} as const;

const ogcServiceVersionResponseSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    isPartOf: { type: 'string' },
    version: { type: 'integer' },
    immutable: { type: 'boolean', nullable: true },
    collectionsQuery: { type: 'string' },
    collectionQuery: { type: 'string' },
    itemsQuery: { type: 'string' },
    itemQuery: { type: 'string' },
    queryablesQuery: { type: 'string', nullable: true },
    backend: { type: 'string' },
    pageSize: { type: 'integer', minimum: 1, maximum: OGC_MAX_PAGE_SIZE },
    pageSizeMax: { type: 'integer', minimum: 1, maximum: OGC_MAX_PAGE_SIZE },
    jsonLdContext: { ...OGC_JSON_LD_CONTEXT.jsonSchema, nullable: true },
    comment: { type: 'string', nullable: true },
    dateCreated: { type: 'string', format: 'date-time', nullable: true },
    dateModified: { type: 'string', format: 'date-time', nullable: true },
    createdBy: { type: 'string', nullable: true },
    modifiedBy: { type: 'string', nullable: true },
  },
  required: ['id', 'isPartOf', 'version', 'collectionsQuery', 'collectionQuery', 'itemsQuery', 'itemQuery', 'backend', 'pageSize', 'pageSizeMax'],
  additionalProperties: false,
} as const;

const createOgcServiceVersionBodySchema = {
  type: 'object',
  properties: {
    collectionsQuery: { type: 'string' },
    collectionQuery: { type: 'string' },
    itemsQuery: { type: 'string' },
    itemQuery: { type: 'string' },
    queryablesQuery: { type: 'string', nullable: true },
    backend: { type: 'string' },
    pageSize: { type: 'integer', minimum: 1, maximum: OGC_MAX_PAGE_SIZE },
    pageSizeMax: { type: 'integer', minimum: 1, maximum: OGC_MAX_PAGE_SIZE },
    jsonLdContext: { ...OGC_JSON_LD_CONTEXT.jsonSchema, nullable: true },
    comment: { type: 'string', nullable: true },
  },
  required: ['collectionsQuery', 'collectionQuery', 'itemsQuery', 'itemQuery', 'backend'],
  additionalProperties: false,
} as const;

const annotateOgcServiceVersionBodySchema = {
  type: 'object',
  properties: {
    comment: { type: 'string', nullable: true },
  },
  additionalProperties: false,
} as const;

/** Refuse a path that breaks the path rules (400), or that another service has (409). */
function checkPath(path: unknown, exceptId: string | null): string {
  const problem = ogcServicePathProblem(path, exceptId);
  if (problem) throw new RouteError(problem.status, { error: problem.message });
  return path as string;
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export default async function (fastify: FastifyInstance) {
  // Nothing here executes and nothing is a stateless helper, so nothing is exempt.
  registerEntityAuthGuard(fastify, { executeSuffixes: [], exemptSuffixes: [] });
  fastify.addHook('preHandler', async request => {
    if (MUTATING.has(request.method)) requireAdmin(request, 'changing OGC services');
  });

  /** The problem lines, collected once per request: a listing presents every service. */
  const problemsByRequest = new WeakMap<object, Map<string, string[]>>();
  const present = (entity: StoredEntity, request: object) => {
    let problems = problemsByRequest.get(request);
    if (!problems) {
      problems = collectOgcServices().problems;
      problemsByRequest.set(request, problems);
    }
    return { ...toRestApi<Record<string, unknown>>(entity), problems: problems.get(entity.$id) ?? [] };
  };

  registerVersionedEntityRoutes(fastify, {
    noun: 'OGC service',
    type: 'OgcService',
    versionType: 'OgcServiceVersion',
    idKind: 'ogcService',
    // A seed or an import can keep a service's id, so a page or notebook can name it.
    acceptCallerId: true,
    present,
    schemas: {
      list: { tags: ['OgcService'], summary: 'List OGC services', response: { 200: { type: 'array', items: ogcServiceResponseSchema } } },
      create: { tags: ['OgcService'], summary: 'Create OGC service', body: createOgcServiceSchema.body, response: { 201: ogcServiceResponseSchema } },
      get: { tags: ['OgcService'], summary: 'Get OGC service', response: { 200: ogcServiceResponseSchema } },
      update: { tags: ['OgcService'], summary: 'Update OGC service', body: updateOgcServiceSchema.body, response: { 200: ogcServiceResponseSchema } },
      delete: { tags: ['OgcService'], summary: 'Delete OGC service and all its versions (cascading delete)', response: { 204: { type: 'null' } } },
      listVersions: { tags: ['OgcService'], summary: 'List OGC service versions', response: { 200: { type: 'array', items: ogcServiceVersionResponseSchema } } },
      createVersion: { tags: ['OgcService'], summary: 'Save an OGC service version', body: createOgcServiceVersionBodySchema, response: { 201: ogcServiceVersionResponseSchema } },
      getVersion: { tags: ['OgcService'], summary: 'Get OGC service version', response: { 200: ogcServiceVersionResponseSchema } },
      patchVersion: {
        tags: ['OgcService'],
        summary: 'Annotate an OGC service version (comment only; the queries are immutable)',
        body: annotateOgcServiceVersionBodySchema,
        response: { 200: ogcServiceVersionResponseSchema },
      },
      deleteVersion: { tags: ['OgcService'], summary: 'Delete OGC service version', response: { 204: { type: 'null' } } },
    },
    beforeCreate: ({ body }) => ({ path: checkPath(body.path, null) }),
    beforeUpdate: ({ current, updates }) => {
      if (updates.path !== undefined) updates.path = checkPath(updates.path, current.$id);
    },
    createVersion: async ({ parent, body }) => {
      const created = await createOgcServiceVersion(parent as unknown as PersistedOgcService, body as unknown as CreateOgcServiceVersionInput);
      return { created: created as unknown as StoredEntity };
    },
    annotateVersion: async (version, annotations) => await annotateOgcServiceVersion(version.$id, {
      comment: annotations.comment as string | null | undefined,
    }) as unknown as StoredEntity,
  });
}
