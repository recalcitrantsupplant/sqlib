/**
 * Entity schema for OgcServiceVersion.
 *
 * An immutable snapshot of a service: the five query versions it runs, one
 * for each OGC resource (the queryables query is optional), the backend they
 * run against, the page sizes and the optional JSON-LD terms. The roles of
 * each query come from its reserved variable names. Checked on write by
 * `OgcServiceVersionWriter`.
 */

import type { Schema } from '../schema.js';
import type { OgcContextTerm } from '@sparql-query-lib/tools';
import { rdf, xsd, sqlib, sdo } from '../namespaces.js';
import { AUTHORSHIP_PROPERTIES } from '../authorship.js';

export const OgcServiceVersionSchema = {
  '@type': sqlib.OgcServiceVersion,
  isPartOf: {
    '@id': sdo.isPartOf,
    '@type': sqlib.IRI,
    '@references': { types: ['OgcService'] },
  },
  version: {
    '@id': sdo.version,
    '@type': xsd.integer,
  },
  immutable: {
    '@id': sqlib.isImmutable,
    '@type': xsd.boolean,
    '@optional': true,
  },
  collectionsQuery: {
    '@id': sqlib.collectionsQuery,
    '@type': sqlib.IRI,
    '@references': { types: ['QueryVersion'] },
  },
  collectionQuery: {
    '@id': sqlib.collectionQuery,
    '@type': sqlib.IRI,
    '@references': { types: ['QueryVersion'] },
  },
  itemsQuery: {
    '@id': sqlib.itemsQuery,
    '@type': sqlib.IRI,
    '@references': { types: ['QueryVersion'] },
  },
  itemQuery: {
    '@id': sqlib.itemQuery,
    '@type': sqlib.IRI,
    '@references': { types: ['QueryVersion'] },
  },
  queryablesQuery: {
    '@id': sqlib.queryablesQuery,
    '@type': sqlib.IRI,
    '@optional': true,
    '@references': { types: ['QueryVersion'] },
  },
  backend: {
    '@id': sqlib.backendId,
    '@type': sqlib.IRI,
    '@references': { types: ['Backend'] },
  },
  pageSize: {
    '@id': sqlib.pageSize,
    '@type': xsd.integer,
  },
  pageSizeMax: {
    '@id': sqlib.pageSizeMax,
    '@type': xsd.integer,
  },
  jsonLdContext: {
    '@id': sqlib.jsonLdContext,
    '@type': rdf.JSON,
    '@jsonShape': 'OgcJsonLdContext',
    '@optional': true,
  },
  comment: {
    '@id': sdo.comment,
    '@optional': true,
  },
  dateCreated: {
    '@id': sdo.dateCreated,
    '@type': xsd.dateTime,
    '@optional': true,
  },
  dateModified: {
    '@id': sdo.dateModified,
    '@type': xsd.dateTime,
    '@optional': true,
  },
  ...AUTHORSHIP_PROPERTIES,
} as const satisfies Schema;

export interface PersistedOgcServiceVersion {
  $id: string;
  '@type'?: 'OgcServiceVersion';
  isPartOf: string;
  version: number;
  immutable?: boolean | null;
  collectionsQuery: string;
  collectionQuery: string;
  itemsQuery: string;
  itemQuery: string;
  queryablesQuery?: string | null;
  backend: string;
  pageSize: number;
  pageSizeMax: number;
  jsonLdContext?: Record<string, OgcContextTerm> | null;
  comment?: string | null;
  dateCreated?: string | null;
  dateModified?: string | null;
  createdBy?: string | null;
  modifiedBy?: string | null;
}
