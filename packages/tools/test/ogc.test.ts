import { describe, expect, it } from 'vitest';
import {
  checkOgcContext,
  checkOgcServicePath,
  combineCql,
  cqlBboxClause,
  cqlComparisons,
  cqlDatetimeClauses,
  cqlProperties,
  cqlQueryableValues,
  ogcCollectionBody,
  ogcJsonLdContext,
  ogcLexicalProperties,
  ogcParamKinds,
  ogcQueryablesFromRows,
  ogcQueryRoles,
  OgcRequestError,
  parseBbox,
  parseCql2Json,
  parseDatetime,
  parseLimit,
  parseOffset,
  renameCqlProperties,
  splitBbox,
  type OgcQueryShape,
} from '../src/ogc.js';

const itemsShape: OgcQueryShape = {
  isSelect: true,
  inputs: {
    tables: [['collectionId'], ['minx', 'miny', 'maxx', 'maxy'], ['datetimeStart', 'datetimeEnd'], ['skipGeometry'], ['zone']],
    limits: ['1'],
    offsets: ['2'],
  },
  outputs: ['featureId', 'feature', 'geometry', 'name', 'zone'],
};

describe('checkOgcServicePath', () => {
  it.each(['rail', 'rail/2026', 'a/b/c', 'x-1'])('accepts %s', path => {
    expect(checkOgcServicePath(path)).toBeNull();
  });

  it.each(['', 'Rail', '/rail', 'rail/', 'a/b/c/d', '-rail', 'rail_x', 7])('refuses %s', path => {
    expect(checkOgcServicePath(path)).toMatch(/one to three segments/);
  });

  it('refuses an OGC resource name as a segment', () => {
    expect(checkOgcServicePath('rail/collections')).toContain('"collections"');
    expect(checkOgcServicePath('items')).toContain('"items"');
  });
});

describe('ogcQueryRoles', () => {
  it('gives an items query its roles from the reserved names', () => {
    const { roles, problems } = ogcQueryRoles('items', itemsShape);
    expect(problems).toEqual([]);
    expect(roles).toMatchObject({
      collectionIdInput: true,
      bbox: true,
      datetime: true,
      skipGeometry: true,
      filter: false,
      limit: '1',
      offset: '2',
      queryables: ['zone'],
      properties: ['name', 'zone'],
      outputs: ['featureId', 'feature', 'geometry'],
    });
  });

  it('needs the identifying output and input of each slot', () => {
    const bare: OgcQueryShape = { isSelect: true, inputs: { tables: [], limits: [], offsets: [] }, outputs: ['x'] };
    expect(ogcQueryRoles('collections', bare).problems).toEqual(['the collections query must return ?collectionId']);
    expect(ogcQueryRoles('collection', bare).problems).toContain('the collection query must declare VALUES ?collectionId { UNDEF }');
    expect(ogcQueryRoles('items', bare).problems).toEqual(['the items query must return ?featureId']);
    expect(ogcQueryRoles('item', bare).problems).toContain('the item query must declare VALUES ?featureId { UNDEF }');
    expect(ogcQueryRoles('queryables', bare).problems).toEqual(['the queryables query must return ?property']);
  });

  it('refuses a split bbox, a queryable that is an OGC parameter and cursor without filter', () => {
    const shape: OgcQueryShape = {
      isSelect: true,
      inputs: { tables: [['minx', 'miny'], ['maxx', 'maxy'], ['limit'], ['cursor']], limits: [], offsets: [] },
      outputs: ['featureId'],
    };
    const { problems } = ogcQueryRoles('items', shape);
    expect(problems.filter(p => p.includes('?minx ?miny ?maxx ?maxy'))).toHaveLength(2);
    expect(problems).toContain('?limit cannot be a queryable: "limit" is an OGC parameter');
    expect(problems).toContain('?cursor needs ?filter: cursor paging is cql2 mode');
  });

  it('refuses inputs that a slot does not fill, and anything but a SELECT', () => {
    const shape: OgcQueryShape = { isSelect: false, inputs: { tables: [['zone']], limits: [], offsets: [] }, outputs: ['collectionId'] };
    expect(ogcQueryRoles('collections', shape).problems).toEqual(['the collections query must be a SELECT', '?zone is not an input of the collections query']);
  });

  it('needs all four bbox outputs of a collection, or none', () => {
    const shape: OgcQueryShape = { isSelect: true, inputs: { tables: [], limits: [], offsets: [] }, outputs: ['collectionId', 'minx', 'miny'] };
    expect(ogcQueryRoles('collections', shape).problems).toEqual(['the collections query must return all of ?minx ?miny ?maxx ?maxy, or none']);
  });
});

describe('ogcParamKinds', () => {
  it('gives each filled variable its kind', () => {
    const { roles } = ogcQueryRoles('items', itemsShape);
    expect(ogcParamKinds(roles, { zone: { type: 'integer' } })).toEqual({
      collectionId: { kind: 'string' },
      minx: { kind: 'decimal', list: true },
      miny: { kind: 'decimal', list: true },
      maxx: { kind: 'decimal', list: true },
      maxy: { kind: 'decimal', list: true },
      datetimeStart: { kind: 'dateTime' },
      datetimeEnd: { kind: 'dateTime' },
      skipGeometry: { kind: 'boolean' },
      '1': { kind: 'integer' },
      '2': { kind: 'integer' },
      zone: { kind: 'integer', list: true },
    });
  });
});

describe('collections and queryables from rows', () => {
  it('builds a collection with its extent', () => {
    expect(ogcCollectionBody({ collectionId: 'stations', title: 'Stations', minx: '1', miny: '2', maxx: '3', maxy: '4' })).toMatchObject({
      id: 'stations',
      title: 'Stations',
      extent: { spatial: { bbox: [[1, 2, 3, 4]] } },
    });
  });

  it('reads types, titles and values, and keeps only the items queryables', () => {
    const rows = [
      { property: 'zone', type: 'integer', title: 'Zone' },
      { property: 'zone', value: '1' },
      { property: 'zone', value: '2' },
      { property: 'zone', value: 'two' },
      { property: 'colour', value: 'red' },
    ];
    expect(ogcQueryablesFromRows(rows, ['zone', 'stepFree'])).toEqual({
      zone: { type: 'integer', title: 'Zone', values: [1, 2] },
      stepFree: { type: 'string' },
    });
  });
});

describe('cqlQueryableValues', () => {
  const queryables = new Set(['zone', 'name']);

  it('reads an and of = and in as the values of each queryable', () => {
    const filter = { op: 'and', args: [
      { op: 'in', args: [{ property: 'zone' }, [1, 2]] },
      { op: '=', args: [{ property: 'name' }, 'Central'] },
    ] };
    expect([...cqlQueryableValues(filter, queryables)]).toEqual([['zone', [1, 2]], ['name', ['Central']]]);
  });

  it('keeps the values that both comparisons on one queryable allow', () => {
    const filter = { op: 'and', args: [
      { op: 'in', args: [{ property: 'zone' }, [1, 2]] },
      { op: 'in', args: [{ property: 'zone' }, [2, 3]] },
    ] };
    expect(cqlQueryableValues(filter, queryables).get('zone')).toEqual([2]);
  });

  it('refuses or, other operators and unknown properties', () => {
    expect(() => cqlQueryableValues({ op: 'or', args: [] }, queryables)).toThrow(OgcRequestError);
    expect(() => cqlQueryableValues({ op: '<', args: [{ property: 'zone' }, 2] }, queryables)).toThrow(OgcRequestError);
    expect(() => cqlQueryableValues({ op: '=', args: [{ property: 'colour' }, 'red'] }, queryables)).toThrow(/colour/);
  });
});

describe('OGC parameters', () => {
  it('reads a bbox', () => {
    expect(parseBbox('110,-45, 155,-10')).toEqual([110, -45, 155, -10]);
    expect(() => parseBbox('1,2,3')).toThrow(OgcRequestError);
    expect(parseBbox('1,2,0,3,4,9')).toEqual([1, 2, 3, 4]);
    expect(parseBbox('170,0,-170,10')).toEqual([170, 0, -170, 10]);
    expect(splitBbox([170, 0, -170, 10])).toEqual([
      [170, 0, 180, 10],
      [-180, 0, -170, 10],
    ]);
    expect(splitBbox([1, 2, 3, 4])).toEqual([[1, 2, 3, 4]]);
    expect(() => parseBbox('0,10,1,5')).toThrow(/latitudes/);
  });

  it('reads a datetime instant and interval', () => {
    expect(parseDatetime('2020-01-01T00:00:00Z')).toEqual({ start: '2020-01-01T00:00:00Z', end: '2020-01-01T00:00:00Z' });
    expect(parseDatetime('2020-01-01/..')).toEqual({ start: '2020-01-01T00:00:00Z', end: null });
    expect(parseDatetime('/2021-06-30T12:00:00+10:00')).toEqual({ start: null, end: '2021-06-30T12:00:00+10:00' });
    expect(() => parseDatetime('../..')).toThrow(OgcRequestError);
    expect(() => parseDatetime('2021-01-01/2020-01-01')).toThrow(/after/);
    expect(() => parseDatetime('yesterday')).toThrow(/RFC 3339/);
  });

  it('reads limit and offset', () => {
    expect(parseLimit(undefined, undefined)).toBe(10);
    expect(parseLimit('50', { max: 20 })).toBe(20);
    expect(() => parseLimit('0', undefined)).toThrow(OgcRequestError);
    expect(() => parseLimit('-1', undefined)).toThrow(OgcRequestError);
    expect(parseOffset(undefined)).toBe(0);
    expect(parseOffset('30')).toBe(30);
    expect(() => parseOffset('x')).toThrow(OgcRequestError);
  });
});

describe('CQL2-JSON', () => {
  const filter = { op: 'and', args: [{ op: '=', args: [{ property: 'name' }, 'Ayr'] }, { op: '>', args: [{ property: 'area' }, 3] }] };

  it('parses JSON and refuses anything else', () => {
    expect(parseCql2Json(JSON.stringify(filter))).toEqual(filter);
    expect(() => parseCql2Json('name = 1')).toThrow(/cql2-json/);
    expect(() => parseCql2Json('[1]')).toThrow(/op/);
  });

  it('lists and renames properties', () => {
    expect(cqlProperties(filter)).toEqual(['name', 'area']);
    expect(cqlComparisons(filter)).toEqual([
      { op: '=', property: 'name' },
      { op: '>', property: 'area' },
    ]);
    const renamed = renameCqlProperties(filter, name => `urn:f:${name}`);
    expect(cqlProperties(renamed)).toEqual(['urn:f:name', 'urn:f:area']);
  });

  it('builds bbox, datetime and combined clauses', () => {
    expect(cqlBboxClause('g', [1, 2, 3, 4])).toEqual({ op: 's_intersects', args: [{ property: 'g' }, { bbox: [1, 2, 3, 4] }] });
    expect(cqlBboxClause('g', [170, 0, -170, 10])).toEqual({
      op: 'or',
      args: [
        { op: 's_intersects', args: [{ property: 'g' }, { bbox: [170, 0, 180, 10] }] },
        { op: 's_intersects', args: [{ property: 'g' }, { bbox: [-180, 0, -170, 10] }] },
      ],
    });
    expect(cqlDatetimeClauses('t', { start: 'a', end: null })).toEqual([{ op: '>=', args: [{ property: 't' }, { timestamp: 'a' }] }]);
    expect(cqlDatetimeClauses('t', { start: 'a', end: 'a' })).toEqual([{ op: '=', args: [{ property: 't' }, { timestamp: 'a' }] }]);
    expect(combineCql([])).toBeNull();
    expect(combineCql([filter])).toBe(filter);
    expect(combineCql([1, 2])).toEqual({ op: 'and', args: [1, 2] });
  });
});

describe('JSON-LD terms of a service', () => {
  const XSD = 'http://www.w3.org/2001/XMLSchema#';

  it('accepts @id with @type or @language, on properties the collection returns', () => {
    expect(checkOgcContext(undefined, ['name'])).toBeNull();
    expect(checkOgcContext({ name: { '@id': 'https://example.org/rail/name', '@language': 'en' }, line: { '@id': 'https://example.org/rail/onLine', '@type': '@id' } }, ['name', 'line'])).toBeNull();
  });

  it('names the term that is wrong', () => {
    expect(checkOgcContext({ colour: { '@id': 'https://example.org/rail/colour' } }, ['name'])).toContain('jsonLdContext.colour');
    expect(checkOgcContext({ name: { '@id': 'name' } }, ['name'])).toContain('jsonLdContext.name.@id');
    expect(checkOgcContext({ name: { '@id': 'https://x.org/n', '@vocab': 'https://x.org/' } }, ['name'])).toContain('"@vocab" is not allowed');
    expect(checkOgcContext({ name: { '@id': 'https://x.org/n', '@type': '@id', '@language': 'en' } }, ['name'])).toContain('not both');
  });

  it('keeps decimals lexical, and builds the served context around the terms', () => {
    const terms = { price: { '@id': 'https://x.org/price', '@type': `${XSD}decimal` }, zone: { '@id': 'https://x.org/zone', '@type': `${XSD}integer` } };
    expect(ogcLexicalProperties(terms)).toEqual(['price']);
    const context = ogcJsonLdContext(terms)['@context'] as Record<string, unknown>;
    expect(context).not.toHaveProperty('@base');
    expect(context).toMatchObject({ id: '@id', properties: '@nest', links: null, ...terms });
  });
});
