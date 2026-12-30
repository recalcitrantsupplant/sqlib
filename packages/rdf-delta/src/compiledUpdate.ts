/**
 * Compile a SPARQL update for `deriveInPlace` (`inPlace.ts`).
 *
 * This is the step that needs the parser. Each operation becomes one SELECT
 * over its WHERE clause, and its two templates as terms. The result is JSON, so
 * a build can compile the updates of an application and ship them. The code
 * that runs them then needs no SPARQL parser.
 */

import { compileQueryTemplate } from '@sparql-query-lib/compiler';
import { UnsupportedUpdateError } from './errors.js';
import type { CompiledOperation, TemplateQuad, TemplateTerm } from './inPlace.js';
import { expandIri, extendContext, parseUpdate, planUpdate, type AstTerm, type ContextDef, type QuadsEntry } from './plan.js';

/** A triple of a template block, as Traqula parses it. */
interface AstTriple {
  type: string;
  subject: AstNode;
  predicate: AstNode;
  object: AstNode;
  annotations?: unknown[];
}

/** A term, or a `[ … ]` or `( … )` whose triples hang off `identifier`. */
type AstNode = AstTerm & {
  label?: string;
  langOrIri?: string | AstTerm;
  identifier?: AstNode;
  triples?: AstTriple[];
};

export interface CompileOperationsOptions {
  /** How the update is named in error messages. */
  name?: string;
}

/**
 * Compile each operation of an update. The `VALUES … { UNDEF }` parameters of
 * the WHERE clauses become slots, which `bindOperations` fills.
 *
 * Throws {@link UnsupportedUpdateError} for a graph-management operation: it
 * names a graph, and no template lists its triples.
 */
export function compileUpdateOperations(
  updateString: string,
  { name = 'update' }: CompileOperationsOptions = {},
): CompiledOperation[] {
  const { operations } = planUpdate(updateString);
  let context: ContextDef[] = [];
  return parseUpdate(updateString).updates.map((unit, index) => {
    context = extendContext(context, unit.context ?? []);
    const plan = operations[index]!;
    if (plan.kind === 'graph') {
      throw new UnsupportedUpdateError(`Operation ${index + 1} of '${name}' is ${plan.form.toUpperCase()}, which has no templates to compile.`);
    }
    const { operation } = unit;
    const defaultGraph = operation.graph ? expandIri(operation.graph, context) : undefined;
    const quads = (entries: QuadsEntry[] | undefined) => templateQuads(entries, context, defaultGraph);
    return {
      select: plan.ground
        ? null
        : compileQueryTemplate(`${plan.prologue}\nSELECT *${plan.datasetText ? `\n${plan.datasetText}` : ''}\nWHERE ${plan.whereText}`, {
            name: `${name}, operation ${index + 1}`,
          }).template,
      delete: plan.form === 'deletedata' || plan.form === 'deletewhere' ? quads(operation.data) : quads(operation.delete),
      insert: plan.form === 'insertdata' ? quads(operation.data) : quads(operation.insert),
    };
  });
}

function templateQuads(
  entries: QuadsEntry[] | undefined,
  context: ContextDef[],
  defaultGraph: string | undefined,
): TemplateQuad[] {
  const out: TemplateQuad[] = [];
  for (const entry of entries ?? []) {
    const block = (entry.type === 'graph' ? entry.triples : entry) as { triples: AstTriple[] };
    let graph: TemplateTerm | null = defaultGraph === undefined ? null : { iri: defaultGraph };
    if (entry.type === 'graph') graph = templateTerm(entry.graph as AstNode, context);

    /** Add the triples of a collection, and give the term that stands for it. */
    const node = (term: AstNode): TemplateTerm => {
      if (term.type !== 'tripleCollection') return templateTerm(term, context);
      add(term.triples ?? []);
      return templateTerm(term.identifier!, context);
    };
    const add = (triples: AstTriple[]): void => {
      for (const triple of triples) {
        // A collection can also stand alone, as in `[ :p :o ] .`
        if (triple.type === 'tripleCollection') {
          node(triple as unknown as AstNode);
          continue;
        }
        if (triple.annotations?.length) throw new UnsupportedUpdateError('A template with a triple annotation cannot be compiled.');
        out.push({ subject: node(triple.subject), predicate: node(triple.predicate), object: node(triple.object), graph });
      }
    };
    add(block.triples);
  }
  return out;
}

function templateTerm(term: AstNode, context: ContextDef[]): TemplateTerm {
  switch (term.type === 'term' ? term.subType : '') {
    case 'variable':
      return { variable: term.value };
    case 'namedNode':
      return { iri: expandIri(term, context) };
    case 'blankNode':
      return { blank: term.label! };
    case 'literal': {
      const kind = term.langOrIri;
      if (kind === undefined) return { literal: term.value };
      if (typeof kind === 'string') return { literal: term.value, language: kind };
      return { literal: term.value, datatype: expandIri(kind, context) };
    }
    default:
      throw new UnsupportedUpdateError(`A template term of type '${term.subType ?? term.type}' cannot be compiled.`);
  }
}
