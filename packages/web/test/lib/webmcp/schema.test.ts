import { describe, expect, it } from 'vitest';
import { NO_INPUT, validateInput, type JsonSchema } from '../../../src/lib/webmcp/schema';

const schema: JsonSchema = {
  type: 'object',
  properties: {
    name: { type: 'string', minLength: 1 },
    count: { type: 'integer', minimum: 1 },
    kind: { type: 'string', enum: ['query', 'ruleSet'] },
    rows: { type: 'array', items: { type: 'object', properties: { v: { type: 'number' } } } },
  },
  required: ['name'],
  additionalProperties: false,
};

describe('validateInput', () => {
  it('accepts an input that fits', () => {
    expect(validateInput(schema, { name: 'a', count: 2, kind: 'query', rows: [{ v: 1 }] })).toBeNull();
  });

  it('names a missing required field', () => {
    expect(validateInput(schema, {})).toBe('name is required');
  });

  it('names an unknown field', () => {
    expect(validateInput(schema, { name: 'a', other: 1 })).toBe('other is not a known field');
  });

  it('checks types, lengths, minimums and enums', () => {
    expect(validateInput(schema, { name: '' })).toBe('name must have at least 1 characters');
    expect(validateInput(schema, { name: 'a', count: 1.5 })).toBe('count must be an integer');
    expect(validateInput(schema, { name: 'a', count: 0 })).toBe('count must be at least 1');
    expect(validateInput(schema, { name: 'a', kind: 'x' })).toBe('kind must be one of: query, ruleSet');
  });

  it('gives the path of a problem inside an array', () => {
    expect(validateInput(schema, { name: 'a', rows: [{ v: 1 }, { v: 'x' }] })).toBe('rows[1].v must be a number');
  });

  it('refuses any field for NO_INPUT', () => {
    expect(validateInput(NO_INPUT, {})).toBeNull();
    expect(validateInput(NO_INPUT, { a: 1 })).toBe('a is not a known field');
  });
});
