import { describe, expect, it } from 'vitest';
import { withFootnotes } from './footnotes.js';

describe('withFootnotes', () => {
  const body = '## One\n\nText.[^a]\n\n## Two\n\nOther.[^c]\n\n[^a]: Note a.[^b]\n\n    More of it.\n\n[^b]: Note b.\n[^c]: Note c.\n';

  it('adds the notes a part of a page points to, and the notes those point to', () => {
    expect(withFootnotes('## One\n\nText.[^a]', body)).toBe('## One\n\nText.[^a]\n\n[^a]: Note a.[^b]\n\n    More of it.\n\n[^b]: Note b.');
  });

  it('takes a note out of the quote it is written in', () => {
    expect(withFootnotes('Text.[^q]', 'Text.[^q]\n\n> [^q]: One\n> two')).toBe('Text.[^q]\n\n[^q]: One\ntwo');
  });

  it('leaves a part alone that has its notes, no mark, or a mark without a note', () => {
    for (const part of [body, '## Two', 'Text.[^none]', '`[^a]`']) expect(withFootnotes(part, body)).toBe(part);
  });
});
