/**
 * `deriveInPlace` against the same oracle as `derivePatch`: apply the derived
 * change to one store and run the update on an identical one, then compare.
 * Each case also checks that the derivation leaves its store unchanged.
 */

import { readFileSync } from 'node:fs';
import * as oxigraph from 'oxigraph';
import { describe, expect, it } from 'vitest';
import { bindOperations, compileUpdateOperations, deriveInPlace } from '../src/index.js';
import { canonical, dump, storeFrom } from './support/harness.js';

const DATA = `
<http://ex/a> <http://ex/p> <http://ex/b> .
<http://ex/a> <http://ex/q> "1"^^<http://www.w3.org/2001/XMLSchema#integer> .
<http://ex/c> <http://ex/p> <http://ex/d> .
<http://ex/a> <http://ex/name> "Alice"@en .
<http://ex/e> <http://ex/p> _:shared .
_:shared <http://ex/q> "nested" .
<http://ex/a> <http://ex/p> <http://ex/b> <http://ex/g1> .
<http://ex/x> <http://ex/p> <http://ex/y> <http://ex/g1> .
<http://ex/x> <http://ex/p> <http://ex/z> <http://ex/g2> .
`;
const P = 'PREFIX : <http://ex/> ';

const lines = (store: oxigraph.Store) => dump(store).split('\n').filter(Boolean).sort();

const CASES: Record<string, string> = {
  'INSERT DATA in two graphs, one quad present': 'INSERT DATA { :a :p :b . GRAPH :g1 { :n :p :o } }',
  'DELETE DATA, one quad absent': 'DELETE DATA { :a :p :b . :no :p :o }',
  'DELETE WHERE with a graph variable': 'DELETE WHERE { GRAPH ?g { :x :p ?o } }',
  'a move between graphs': 'DELETE { GRAPH ?g { :x :p ?o } } INSERT { GRAPH :g3 { :x :p ?o } } WHERE { GRAPH ?g { :x :p ?o } }',
  'WITH and an unqualified template': 'WITH :g1 DELETE { ?s :p ?o } INSERT { ?s :q ?o } WHERE { ?s :p ?o }',
  'USING': 'INSERT { GRAPH :copy { ?s ?p ?o } } USING :g1 USING :g2 WHERE { ?s ?p ?o }',
  'a quad deleted and inserted again stays': 'DELETE { ?s :p ?o } INSERT { ?s :p ?o } WHERE { ?s :p ?o }',
  'an unbound variable drops the quad': 'INSERT { ?s :seen ?n , :yes } WHERE { ?s :p ?o OPTIONAL { ?s :name ?n } }',
  'a literal subject drops the quad': 'INSERT { ?n :of ?s } WHERE { ?s :name|:p ?n }',
  'literals with a language, a datatype and a shorthand': 'INSERT { ?s :v "x"@en-GB , "2"^^:dt , 3 , 1.5 , true , "plain" } WHERE { ?s :name ?n }',
  'a blank node, a property list and a collection': 'INSERT { ?s :r [ :list ( 1 2 ) ; :back _:b ] . _:b :s ?s } WHERE { ?s :p ?o }',
  'a stored blank node is deleted': 'DELETE { ?b :q ?v } WHERE { :e :p ?b . ?b :q ?v }',
  'a BASE and a prefix from an earlier operation': 'BASE <http://ex/> INSERT DATA { <n> :p <o> } ; INSERT { <m> :p ?o } WHERE { <n> :p ?o }',
  'an operation reads what an earlier one wrote': 'INSERT { ?s :t :T } WHERE { ?s :name ?n } ; DELETE { ?s :name ?n } INSERT { ?s :u ?n } WHERE { ?s :t :T ; :name ?n } ; DELETE WHERE { ?s :t :T }',
  'a deletion that a later operation puts back': 'DELETE DATA { :a :p :b } ; INSERT { :a :p :b } WHERE { :c :p :d }',
};

describe('deriveInPlace', () => {
  for (const [name, text] of Object.entries(CASES)) {
    for (const data of [DATA, '']) {
      it(`${name}${data ? '' : ', on an empty store'}`, async () => {
        const update = P + text;
        const store = storeFrom(data);
        const expected = storeFrom(dump(store));
        const before = lines(store);
        const { deletions, additions } = deriveInPlace(store, bindOperations(compileUpdateOperations(update)), oxigraph as never) as { deletions: oxigraph.Quad[]; additions: oxigraph.Quad[] };
        expect(lines(store)).toEqual(before);
        for (const quad of deletions) expect(store.has(quad)).toBe(true);
        for (const quad of additions) expect(store.has(quad)).toBe(false);
        for (const quad of deletions) store.delete(quad);
        for (const quad of additions) store.add(quad);
        expected.update(update);
        expect(await canonical(store)).toBe(await canonical(expected));
      });
    }
  }

  it('derives a program with blank nodes', async () => {
    const update = `${P} INSERT { :e :r [ :q "new" ] } WHERE { :e :p ?b } ; DELETE { ?b :q ?v } WHERE { :e :r|:p ?b . ?b :q ?v }`;
    const { deletions, additions } = deriveInPlace(storeFrom(DATA), bindOperations(compileUpdateOperations(update)));
    expect([deletions.length, additions.length]).toEqual([1, 1]);
  });

  // `rdf-canonize` does not read triple terms, so these compare the lines.
  it.each([
    ['a triple term', 'INSERT { ?s :says <<( ?s :p ?o )>> } WHERE { ?s :p ?o FILTER isIRI(?o) }'],
    ['a reified triple, which is not stated', 'INSERT { :z :q << ?s :new ?o ~ :r1 >> } WHERE { ?s :p ?o FILTER isIRI(?o) }'],
    ['annotations', 'INSERT { ?s :new ?o ~ :r1 {| :by :me |} } WHERE { ?s :p ?o FILTER isIRI(?o) }'],
    ['a triple term, read back and deleted', 'INSERT DATA { :z :q <<( :a :p "x"@en )>> } ; DELETE { ?z :q ?t } INSERT { ?z :old ?t } WHERE { ?z :q ?t FILTER isTRIPLE(?t) }'],
  ])('RDF 1.2: %s', (_name, text) => {
    const store = storeFrom(DATA);
    const expected = storeFrom(DATA);
    expected.update(P + text);
    const { deletions, additions } = deriveInPlace(store, bindOperations(compileUpdateOperations(P + text)));
    for (const quad of deletions) store.delete(quad as never);
    for (const quad of additions) store.add(quad as never);
    const ground = (from: oxigraph.Store) => lines(from).filter((line) => !line.includes('_:'));
    expect(ground(store)).toEqual(ground(expected));
    expect(additions.length).toBeGreaterThan(0);
  });

  it('takes the applied operations back when a later one fails', () => {
    const store = storeFrom(DATA);
    const before = lines(store);
    const [first] = bindOperations(compileUpdateOperations(`${P} DELETE WHERE { ?s :p ?o }`));
    expect(() => deriveInPlace(store, [first!, { select: 'SELECT nonsense', delete: [], insert: [] }], oxigraph as never)).toThrow();
    expect(lines(store)).toEqual(before);
  });
});

describe('compileUpdateOperations', () => {
  const set = (vars: string[], ...rows: string[][]) => ({
    head: { vars },
    results: { bindings: rows.map((row) => Object.fromEntries(row.map((value, i) => [vars[i], { type: 'uri' as const, value }]))) },
  });
  const update = `${P} DELETE { ?s :p ?o } WHERE { VALUES ?s { UNDEF } ?s :p ?o } ; INSERT { ?a :q ?b } WHERE { VALUES (?a ?b) { (UNDEF UNDEF) } }`;

  it('gives JSON whose slots take the argument sets of the whole update', () => {
    const operations = JSON.parse(JSON.stringify(compileUpdateOperations(update)));
    const bound = bindOperations(operations, [set(['s'], ['http://ex/a']), set(['a', 'b'], ['http://ex/1', 'http://ex/2'], ['http://ex/3', 'http://ex/4'])]);
    const { deletions, additions } = deriveInPlace(storeFrom(DATA), bound, oxigraph as never) as { deletions: oxigraph.Quad[]; additions: oxigraph.Quad[] };
    expect(deletions.map(String)).toEqual(['<http://ex/a> <http://ex/p> <http://ex/b>']);
    expect(additions.map(String)).toEqual(['<http://ex/1> <http://ex/q> <http://ex/2>', '<http://ex/3> <http://ex/q> <http://ex/4>']);
  });

  it('gives an operation no rows when its set has none', () => {
    const bound = bindOperations(compileUpdateOperations(update), [set(['s'], ['http://ex/a']), set(['a', 'b'])]);
    expect(deriveInPlace(storeFrom(DATA), bound, oxigraph as never).additions).toEqual([]);
  });

  it('refuses a slot with no argument and an argument with no slot', () => {
    const operations = compileUpdateOperations(update);
    expect(() => bindOperations(operations, [set(['s'], ['http://ex/a'])])).toThrow('Slots with no argument: [a, b]');
    expect(() => bindOperations(operations, [set(['s'], ['http://ex/a']), set(['a', 'b']), set(['z'])])).toThrow('Arguments with no slot: [z]');
  });

  it('refuses a graph-management operation by name', () => {
    expect(() => compileUpdateOperations('CLEAR ALL', { name: 'reset' })).toThrow("Operation 1 of 'reset' is CLEAR");
  });

  it('leaves the runner with no import of a parser', () => {
    const source = readFileSync(new URL('../src/inPlace.ts', import.meta.url), 'utf8');
    const imports = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
    expect(imports).toEqual(['@sparql-query-lib/runtime', './terms.js']);
  });
});
