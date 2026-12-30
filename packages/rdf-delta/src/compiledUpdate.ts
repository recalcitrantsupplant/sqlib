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
import type { BoundOperation, CompiledOperation, TemplateQuad, TemplateTerm } from './inPlace.js';
import { expandIri, parseUpdate, planOperations, type AstTerm, type ContextDef, type GraphOperationPlan, type QuadsEntry } from './plan.js';

const RDF_REIFIES = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#reifies';

/** A triple of a template block, as Traqula parses it. */
interface AstTriple {
  type: string;
  subject: AstNode;
  predicate: AstNode;
  object: AstNode;
  /** `~ reifier`, or a `{| … |}` block, whose triples have the reifier as subject. */
  annotations?: ({ val: AstNode; type?: undefined } | AstNode)[];
}

/** A term, or a `[ … ]`, `( … )` or `<< … >>` whose triples hang off `identifier`. */
type AstNode = AstTerm & {
  /** The parts of a triple term. */
  subject?: AstNode;
  predicate?: AstNode;
  object?: AstNode;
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
  return templateOperations(updateString).map((operation, index) => {
    if ('kind' in operation) {
      throw new UnsupportedUpdateError(`Operation ${index + 1} of '${name}' is ${operation.form.toUpperCase()}, which has no templates to compile.`);
    }
    const { select } = operation;
    return { ...operation, select: select === null ? null : compileQueryTemplate(select, { name: `${name}, operation ${index + 1}` }).template };
  });
}

/** Each operation with its WHERE clause as SELECT text, or the plan of a graph-management operation. */
export function templateOperations(updateString: string): Array<BoundOperation | GraphOperationPlan> {
  return planOperations(parseUpdate(updateString).updates).map(({ plan, operation, context }) => {
    if (plan.kind === 'graph') return plan;
    const defaultGraph = operation.graph ? expandIri(operation.graph, context) : undefined;
    const quads = (entries: QuadsEntry[] | undefined) => templateQuads(entries, context, defaultGraph);
    return {
      select: plan.ground
        ? null
        : `${plan.prologue}\nSELECT *${plan.datasetText ? `\n${plan.datasetText}` : ''}\nWHERE ${plan.whereText}`,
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
      const identifier = templateTerm(term.identifier!, context);
      // `<< s p o >>` names a triple and does not state it.
      if (term.subType === 'reifiedTriple') reify(identifier, tripleOf(term.triples![0]!));
      else add(term.triples ?? []);
      return identifier;
    };
    const tripleOf = ({ subject, predicate, object }: AstTriple): [TemplateTerm, TemplateTerm, TemplateTerm] =>
      [node(subject), node(predicate), node(object)];
    const reify = (reifier: TemplateTerm, triple: [TemplateTerm, TemplateTerm, TemplateTerm]): void => {
      out.push({ subject: reifier, predicate: { iri: RDF_REIFIES }, object: { triple }, graph });
    };
    const add = (triples: AstTriple[]): void => {
      for (const triple of triples) {
        // A collection can also stand alone, as in `[ :p :o ] .`
        if (triple.type === 'tripleCollection') {
          node(triple as unknown as AstNode);
          continue;
        }
        const [subject, predicate, object] = tripleOf(triple);
        out.push({ subject, predicate, object, graph });
        for (const annotation of triple.annotations ?? []) {
          const reifier = 'val' in annotation ? annotation.val : annotation.identifier!;
          reify(templateTerm(reifier, context), [subject, predicate, object]);
          if ('triples' in annotation) add(annotation.triples ?? []);
        }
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
    case 'triple':
      return { triple: [templateTerm(term.subject!, context), templateTerm(term.predicate!, context), templateTerm(term.object!, context)] };
    case 'literal': {
      const kind = term.langOrIri;
      if (kind === undefined) return { literal: term.value };
      if (typeof kind === 'string' && !kind.includes('--')) return { literal: term.value, language: kind };
      if (typeof kind === 'string') throw new UnsupportedUpdateError(`A literal with a base direction (@${kind}) cannot be compiled.`);
      return { literal: term.value, datatype: expandIri(kind, context) };
    }
    default:
      throw new UnsupportedUpdateError(`A template term of type '${term.subType ?? term.type}' cannot be compiled.`);
  }
}
