import { describe, expect, it } from 'vitest';
import {
  configFromVersion,
  emptyServiceConfig,
  emptySlots,
  ogcMapUrl,
  ogcServiceUrl,
  propertiesOf,
  queryablesOf,
  reservedRows,
  roleChips,
  validServicePath,
  versionBody,
  type QuerySignature,
} from '@/lib/ogcServiceForm';
import type { OgcServiceVersion } from '@/composables/useApiClient';

const XSD = 'http://www.w3.org/2001/XMLSchema#';

const version = {
  id: 'urn:sqlib:ogc-service-version:1',
  isPartOf: 'urn:sqlib:ogc-service:rail',
  version: 1,
  collectionsQuery: 'urn:q:collections:v1',
  collectionQuery: 'urn:q:collections:v1',
  itemsQuery: 'urn:q:items:v2',
  itemQuery: 'urn:q:item:v1',
  queryablesQuery: 'urn:q:queryables:v1',
  backend: 'urn:sqlib:backend:rail-features',
  pageSize: 10,
  pageSizeMax: 100,
  jsonLdContext: {
    name: { '@id': 'https://example.org/rail/name' },
    zone: { '@id': 'https://example.org/rail/zone', '@type': `${XSD}integer` },
    line: { '@id': 'https://example.org/rail/line', '@type': '@id' },
    label: { '@id': 'https://example.org/rail/label', '@language': 'en' },
  },
} as unknown as OgcServiceVersion;

const items: QuerySignature = {
  outputs: ['featureId', 'feature', 'geometry', 'name', 'zone'],
  valuesInputs: [['collectionId'], ['minx', 'miny', 'maxx', 'maxy'], ['nameContains'], ['zone']],
  limitParameters: ['1'],
  offsetParameters: ['2'],
};

describe('validServicePath', () => {
  it('accepts one to three segments, none an OGC resource name', () => {
    expect(validServicePath('rail')).toBe(true);
    expect(validServicePath('rail/2026')).toBe(true);
    expect(validServicePath('a/b/c/d')).toBe(false);
    expect(validServicePath('Rail')).toBe(false);
    expect(validServicePath('rail/items')).toBe(false);
  });
});

describe('a service version and the screen settings', () => {
  it('reads a version and writes the same body back', () => {
    const config = configFromVersion(version);
    expect(config.jsonLdContext.map((row) => row.kind)).toEqual(['literal', 'datatype', 'iri', 'language']);
    expect(versionBody(config)).toEqual({
      collectionsQuery: version.collectionsQuery,
      collectionQuery: version.collectionQuery,
      itemsQuery: version.itemsQuery,
      itemQuery: version.itemQuery,
      queryablesQuery: version.queryablesQuery,
      backend: version.backend,
      pageSize: 10,
      pageSizeMax: 100,
      jsonLdContext: version.jsonLdContext,
    });
  });

  it('leaves out an empty queryables query and empty terms, and names the empty required slots', () => {
    const config = { ...emptyServiceConfig(), jsonLdContext: [{ property: 'name', iri: '', kind: 'literal' as const, datatype: '', language: '' }] };
    const body = versionBody(config);
    expect(body).not.toHaveProperty('queryablesQuery');
    expect(body).not.toHaveProperty('jsonLdContext');
    expect(emptySlots(config)).toEqual(['Collections', 'Collection', 'Items', 'Item']);
  });
});

describe('roles from reserved names', () => {
  it('lists the queryables and the properties of an items query', () => {
    expect(queryablesOf(items)).toEqual(['nameContains', 'zone']);
    expect(propertiesOf(items)).toEqual(['name', 'zone']);
  });

  it('gives an items query its chips, and marks a missing required name', () => {
    expect(roleChips('items', items).map((chip) => chip.label)).toEqual([
      '?featureId', 'collection', 'geometry', 'IRI', 'bbox', 'paging', 'offset', 'nameContains', 'zone',
    ]);
    const item = roleChips('item', { ...items, valuesInputs: [] });
    expect(item.find((chip) => chip.label === 'VALUES ?featureId')?.state).toBe('missing');
  });
});

describe('ogcServiceUrl and ogcMapUrl', () => {
  it('builds the service URL from the API base and the path', () => {
    expect(ogcServiceUrl('https://api.example.org/', 'rail/2026')).toBe('https://api.example.org/ogc/rail/2026');
  });

  it('links the map page only where the build ships it and the API runs in the browser', () => {
    const demo = { apiBaseUrl: 'browser', appBase: '/', origin: 'https://demo.example.org', mapBundled: true };
    expect(ogcMapUrl(demo, 'rail')).toBe('/map/?service=rail');
    expect(ogcMapUrl({ ...demo, mapBundled: false }, 'rail')).toBeNull();
    expect(ogcMapUrl({ ...demo, apiBaseUrl: 'https://api.example.org' }, 'rail')).toBeNull();
  });
});

describe('reservedRows', () => {
  const text = [
    'SELECT ?collectionId ?title WHERE {',
    '  VALUES ?collectionId { UNDEF }',
    '  ?c <https://example.org/title> ?title .',
    '}',
  ].join('\n');
  const signature: QuerySignature = { outputs: ['collectionId', 'title'], valuesInputs: [['collectionId']], limitParameters: [], offsetParameters: [] };

  it('lists inputs before outputs, required before optional, with the line of each', () => {
    const rows = reservedRows('collection', signature, text);
    expect(rows.map((row) => [row.direction, row.label, row.required, row.present, row.line])).toEqual([
      ['input', '?collectionId', true, true, 2],
      ['output', '?collectionId', true, true, 1],
      ['output', '?title', false, true, 1],
      ['output', '?description', false, false, null],
      ['output', '?minx ?miny ?maxx ?maxy', false, false, null],
      ['output', '?datetimeStart ?datetimeEnd', false, false, null],
    ]);
  });

  it('marks a missing required input, and finds LIMIT by its keyword', () => {
    const item = reservedRows('item', { ...signature, valuesInputs: [] }, text);
    expect(item.find((row) => row.direction === 'input' && row.label === '?featureId')).toMatchObject({ required: true, present: false });
    const paged = reservedRows('items', { ...items, outputs: ['featureId'] }, 'SELECT ?featureId WHERE { }\nLIMIT 0001\nOFFSET 0002');
    expect(paged.find((row) => row.label === 'LIMIT 0001')).toMatchObject({ present: true, line: 2 });
  });
});
