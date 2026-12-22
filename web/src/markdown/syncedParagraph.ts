import { createContext } from 'react';
import { withFootnotes } from '@shared/footnotes';

/** The Markdown of the page being shown, for a synced paragraph the page shows a second time. */
export const PageMarkdown = createContext<string | null>(null);

/** A list item, a quote or a heading is no paragraph. */
const OTHER_BLOCK = /^(?:\s|>|(?:[-+*]|#{1,6}|\d+[.)])\s)/;

/**
 * The synced paragraph `fragment` (`^sync-…`) of `markdown`: one line between blank lines that ends with the id. The
 * server cuts the same text out of the saved page, which is behind the page a reader follows live. Null when the line is
 * not of that shape.
 */
export function syncedParagraph(markdown: string, fragment: string): string | null {
  const lines = markdown.split(/\r\n?|\n/);
  const ends = (line: string) => line.trimEnd().toLowerCase().endsWith(' ' + fragment.toLowerCase());
  const at = lines.findIndex(ends);
  if (at < 0 || lines.filter(ends).length > 1 || lines[at - 1]?.trim() || lines[at + 1]?.trim() || OTHER_BLOCK.test(lines[at])) return null;
  return withFootnotes(lines[at].trimEnd().slice(0, -fragment.length).trimEnd(), markdown);
}
