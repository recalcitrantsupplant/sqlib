import { describe, expect, it } from 'vitest';
import { MAX_ROWS, MAX_TEXT, boundedText, summarizeResult, summarizeRuleRun } from '../../../src/lib/webmcp/results';

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ x: { type: 'literal', value: String(i) } }));

describe('summarizeResult', () => {
  it('caps bindings at MAX_ROWS and keeps the total', () => {
    const summary = summarizeResult({ structured: { head: { vars: ['x'] }, results: { bindings: rows(MAX_ROWS + 5) } } });
    expect(summary).toMatchObject({ kind: 'bindings', vars: ['x'], total: MAX_ROWS + 5, truncated: true });
    expect(summary.kind === 'bindings' && summary.rows.length).toBe(MAX_ROWS);
  });

  it('reads an ASK answer', () => {
    expect(summarizeResult({ structured: { boolean: false } })).toEqual({ kind: 'boolean', value: false });
  });

  it('parses SPARQL Results JSON that arrives as text', () => {
    const raw = JSON.stringify({ head: { vars: ['x'] }, results: { bindings: rows(2) } });
    expect(summarizeResult({ rawContent: raw })).toMatchObject({ kind: 'bindings', total: 2, truncated: false });
  });

  it('cuts a long graph at MAX_TEXT', () => {
    const raw = 'a'.repeat(MAX_TEXT + 1);
    expect(summarizeResult({ rawContent: raw, contentType: 'text/turtle' })).toMatchObject({
      kind: 'text',
      contentType: 'text/turtle',
      length: MAX_TEXT + 1,
      truncated: true,
    });
  });

  it('reports no result', () => {
    expect(summarizeResult({})).toEqual({ kind: 'none' });
  });
});

describe('boundedText', () => {
  it('cuts text and says so', () => {
    expect(boundedText('abcdef', 3)).toEqual({ text: 'abc', truncated: true });
    expect(boundedText('ab', 3)).toEqual({ text: 'ab', truncated: false });
    expect(boundedText(null)).toBeNull();
  });
});

describe('summarizeRuleRun', () => {
  it('counts iterations and returns the final graph as text', () => {
    const summary = summarizeRuleRun({ status: 'fixpoint', iterations: [{}, {}], finalGraphNQuads: '<a> <b> <c> .' });
    expect(summary).toMatchObject({
      status: 'fixpoint',
      iterations: 2,
      graph: { kind: 'text', contentType: 'application/n-quads', text: '<a> <b> <c> .' },
    });
  });
});
