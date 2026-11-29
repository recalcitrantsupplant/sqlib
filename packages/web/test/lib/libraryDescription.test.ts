import { describe, it, expect } from 'vitest';
import {
  libraryDescriptionHtml,
  libraryDescriptionSource,
  libraryDescriptionSummary,
} from '@/lib/libraryDescription';

const tutorial = [
  'Learn what sqlib adds to SPARQL: `VALUES` and *Learn SPARQL*.',
  '',
  'The lessons are numbered tags.',
  '',
  'PREFIX : <https://example.org/rail/>',
  'PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>',
  '',
].join('\n');

describe('library description', () => {
  it('leaves out the PREFIX and BASE lines of a tutorial prologue', () => {
    const source = libraryDescriptionSource(`${tutorial}BASE <https://example.org/>\n`);
    expect(source).not.toMatch(/PREFIX|BASE/);
    expect(source).toContain('The lessons are numbered tags.');
  });

  it('renders the Markdown for the overview', () => {
    const html = libraryDescriptionHtml(tutorial);
    expect(html).toContain('<code>VALUES</code>');
    expect(html).toContain('<em>Learn SPARQL</em>');
    expect(html).not.toContain('example.org/rail');
  });

  it('gives the first paragraph as plain text for a one-line label', () => {
    expect(libraryDescriptionSummary(tutorial)).toBe('Learn what sqlib adds to SPARQL: VALUES and Learn SPARQL.');
  });

  it('gives nothing for a missing description or one with only a prologue', () => {
    expect(libraryDescriptionHtml(null)).toBe('');
    expect(libraryDescriptionSummary('PREFIX : <https://example.org/>')).toBe('');
  });
});
