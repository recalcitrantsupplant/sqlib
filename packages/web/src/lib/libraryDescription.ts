/**
 * A library's description as the screens show it.
 *
 * The description is Markdown. A tutorial library also keeps its prologue
 * there: `PREFIX` and `BASE` lines that the tutorial MCP App prepends to the
 * text it checks (`packages/mcp-app/src/views/tutorial.html`). Those lines are
 * data for the App, so the screens leave them out, as the App does.
 */

import { markdownTitle, renderMarkdown } from './markdown';

const PROLOGUE_LINE = /^\s*(?:PREFIX|BASE)\s/i;

/** The description without its prologue lines. */
export function libraryDescriptionSource(description: string | null | undefined): string {
  return String(description ?? '')
    .split(/\r?\n/)
    .filter((line) => !PROLOGUE_LINE.test(line))
    .join('\n')
    .trim();
}

/** The description as HTML, for the library overview. */
export function libraryDescriptionHtml(description: string | null | undefined): string {
  const source = libraryDescriptionSource(description);
  return source ? renderMarkdown(source) : '';
}

/** The first block of the description as plain text, for a one-line label. */
export function libraryDescriptionSummary(description: string | null | undefined): string {
  const source = libraryDescriptionSource(description);
  return source ? markdownTitle(source) : '';
}
