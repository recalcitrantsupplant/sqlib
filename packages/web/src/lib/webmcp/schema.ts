/**
 * Input checks for page tools.
 *
 * A page tool states its input as JSON Schema, because that is what WebMCP
 * publishes to the agent. This file checks an input against the small part of
 * JSON Schema the page tools use: `type`, `properties`, `required`, `items`,
 * `enum`, `minimum`, `minLength` and `additionalProperties: false`. A schema
 * keyword outside that list is ignored.
 */

export type JsonSchema = {
  type?: 'object' | 'string' | 'number' | 'integer' | 'boolean' | 'array';
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  enum?: readonly (string | number)[];
  minimum?: number;
  minLength?: number;
};

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function check(schema: JsonSchema, value: unknown, path: string): string | null {
  const where = path || 'input';
  switch (schema.type) {
    case 'object': {
      if (typeOf(value) !== 'object') return `${where} must be an object`;
      const record = value as Record<string, unknown>;
      for (const key of schema.required ?? []) {
        if (record[key] === undefined) return `${path ? `${path}.` : ''}${key} is required`;
      }
      for (const [key, entry] of Object.entries(record)) {
        const child = schema.properties?.[key];
        if (!child) {
          if (schema.additionalProperties === false) return `${path ? `${path}.` : ''}${key} is not a known field`;
          continue;
        }
        if (entry === undefined) continue;
        const problem = check(child, entry, path ? `${path}.${key}` : key);
        if (problem) return problem;
      }
      return null;
    }
    case 'array': {
      if (!Array.isArray(value)) return `${where} must be an array`;
      if (!schema.items) return null;
      for (let i = 0; i < value.length; i += 1) {
        const problem = check(schema.items, value[i], `${where}[${i}]`);
        if (problem) return problem;
      }
      return null;
    }
    case 'string':
      if (typeof value !== 'string') return `${where} must be a string`;
      if (schema.minLength !== undefined && value.length < schema.minLength) {
        return `${where} must have at least ${schema.minLength} characters`;
      }
      break;
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) return `${where} must be an integer`;
      break;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${where} must be a number`;
      break;
    case 'boolean':
      if (typeof value !== 'boolean') return `${where} must be true or false`;
      break;
    default:
      break;
  }
  if (schema.minimum !== undefined && typeof value === 'number' && value < schema.minimum) {
    return `${where} must be at least ${schema.minimum}`;
  }
  if (schema.enum && !schema.enum.includes(value as string | number)) {
    return `${where} must be one of: ${schema.enum.join(', ')}`;
  }
  return null;
}

/** The first problem with `value`, or null when it fits `schema`. */
export function validateInput(schema: JsonSchema, value: unknown): string | null {
  return check(schema, value, '');
}

/** An object schema with no required fields and no other fields allowed. */
export const NO_INPUT: JsonSchema = { type: 'object', properties: {}, additionalProperties: false };
