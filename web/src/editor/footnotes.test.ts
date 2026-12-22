import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { Text } from '@codemirror/state';
import { expect, it } from 'vitest';
import { footnoteDefinition } from './footnotes';
import { FOLIO_MARKDOWN_EXTENSIONS } from './markdown-setup';

const doc = Text.of([
  'Text.[^a] More.[^Note]',
  '',
  '```',
  '[^code]: not a note',
  '```',
  '',
  '[^a]: First line',
  'lazy line.',
  '',
  '    Second paragraph.',
  '',
  'After.',
  '[^NOTE]: Upper case label.',
  '[^a]: A second definition.',
]);

it('reads a footnote with its lazy and indented lines and stops at the first line that is neither', () => {
  expect(footnoteDefinition(doc, 'a')).toBe('First line\nlazy line.\n\nSecond paragraph.');
});

it('keeps the indentation of a note past the indentation that makes a line part of it', () => {
  const nested = Text.of(['[^a]: Code:', '', '        code line', '', '    - one', '        - nested']);
  expect(footnoteDefinition(nested, 'a')).toBe('Code:\n\n    code line\n\n- one\n    - nested');
});

it('takes no lazy line into a note with nothing on its first line', () => {
  expect(footnoteDefinition(Text.of(['[^a]:', 'Text of its own.']), 'a')).toBe('');
});

it('reads a label with a no-break space, which is no space to GFM', () => {
  expect(footnoteDefinition(Text.of(['[^a\u00a0b]: The note.']), 'a\u00a0b')).toBe('The note.');
});

it('takes a line of backticks with a backtick after them for text, not for a code block', () => {
  expect(footnoteDefinition(Text.of(['``` a`b', '', '[^a]: The note.']), 'a')).toBe('The note.');
});

it('finds a footnote by its label in any case, and not one in a code block', () => {
  expect(footnoteDefinition(doc, 'note')).toBe('Upper case label.');
  expect(footnoteDefinition(doc, 'code')).toBeUndefined();
  expect(footnoteDefinition(doc, 'missing')).toBeUndefined();
});

it('reads the indented paragraph of a note as a paragraph, not as code, and ends the note at the text after it', () => {
  const parser = markdown({ base: markdownLanguage, extensions: FOLIO_MARKDOWN_EXTENSIONS }).language.parser;
  const names = (source: string) => {
    const found: string[] = [];
    parser.parse(source).iterate({
      enter: (node) => {
        if (['FootnoteDefinition', 'Paragraph', 'CodeBlock', 'BulletList'].includes(node.name)) found.push(node.name + ':' + source.slice(node.from, node.to));
      },
    });
    return found;
  };
  expect(names('Text.\n[^a]: First.\n\n    Second.\n\nAfter.')).toEqual([
    'Paragraph:Text.', 'FootnoteDefinition:[^a]: First.\n\n    Second.', 'Paragraph:First.', 'Paragraph:Second.', 'Paragraph:After.',
  ]);
  expect(names('[^a]: First.\n\n        code')).toContain('CodeBlock:code');
});
