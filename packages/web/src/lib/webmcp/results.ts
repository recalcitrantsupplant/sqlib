/**
 * A run's result, cut down for an agent.
 *
 * The person already sees the full table on screen, so a tool returns at most
 * `MAX_ROWS` rows and the total, or at most `MAX_TEXT` characters of a graph or
 * text body. The rows keep the SPARQL Results JSON form, which the MCP tools
 * use too.
 */

export const MAX_ROWS = 50;
export const MAX_TEXT = 4000;

interface SparqlJson {
  head?: { vars?: string[] };
  results?: { bindings?: Record<string, unknown>[] };
  boolean?: boolean;
}

export type ResultSummary =
  | { kind: 'bindings'; vars: string[]; total: number; rows: Record<string, unknown>[]; truncated: boolean }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'text'; contentType: string | null; length: number; text: string; truncated: boolean }
  | { kind: 'none' };

export function summarizeResult(input: {
  structured?: unknown;
  rawContent?: string | null;
  contentType?: string | null;
}): ResultSummary {
  const structured = input.structured as SparqlJson | null | undefined;
  if (structured && typeof structured === 'object') {
    if (typeof structured.boolean === 'boolean') return { kind: 'boolean', value: structured.boolean };
    const bindings = structured.results?.bindings;
    if (Array.isArray(bindings)) {
      return {
        kind: 'bindings',
        vars: structured.head?.vars ?? [],
        total: bindings.length,
        rows: bindings.slice(0, MAX_ROWS),
        truncated: bindings.length > MAX_ROWS,
      };
    }
  }
  const raw = input.rawContent;
  if (typeof raw === 'string' && raw.length > 0) {
    if (!structured) {
      try {
        const parsed = JSON.parse(raw) as SparqlJson;
        if (parsed && typeof parsed === 'object' && ('results' in parsed || 'boolean' in parsed)) {
          return summarizeResult({ structured: parsed });
        }
      } catch {
        // Not JSON; returned as text below.
      }
    }
    return {
      kind: 'text',
      contentType: input.contentType ?? null,
      length: raw.length,
      text: raw.slice(0, MAX_TEXT),
      truncated: raw.length > MAX_TEXT,
    };
  }
  return { kind: 'none' };
}

/** Cut long text for a report, and say that it was cut. */
export function boundedText(text: string | null | undefined, max = MAX_TEXT): { text: string; truncated: boolean } | null {
  if (typeof text !== 'string') return null;
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false };
}

/** A rule set run, cut down: its status, its iteration count, and the final graph as text. */
export function summarizeRuleRun(result: unknown): Record<string, unknown> | null {
  if (!result || typeof result !== 'object') return null;
  const run = result as {
    status?: string;
    iterations?: unknown[];
    finalGraphContent?: string;
    finalGraphContentType?: string;
    finalGraphNQuads?: string;
    finalTuples?: string[];
  };
  const graph = run.finalGraphContent ?? run.finalGraphNQuads ?? null;
  return {
    status: run.status ?? null,
    iterations: Array.isArray(run.iterations) ? run.iterations.length : null,
    graph: summarizeResult({
      rawContent: graph,
      contentType: run.finalGraphContent ? (run.finalGraphContentType ?? null) : 'application/n-quads',
    }),
    ...(run.finalTuples?.length ? { tuples: run.finalTuples.slice(0, MAX_ROWS), tupleCount: run.finalTuples.length } : {}),
  };
}
