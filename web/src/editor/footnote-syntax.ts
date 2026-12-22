/**
 * A GFM footnote definition (`[^label]: text`) for the editor's markdown parser:
 * a `FootnoteDefinition` block that holds the blocks of the note, as a list item
 * holds its own. Without it a paragraph of a note after a blank line, indented
 * by four spaces as GFM asks, reads as an indented code block.
 */
import type { MarkdownConfig } from '@lezer/markdown';

// A label has up to 999 characters, none of them a bracket, a space, a tab or a line break.
const LABEL = /^\[\^[^[\]\t\n\r ]{1,999}\]:[ \t]*/;
const NOTE_INDENT = 4;

export const FolioFootnoteDefinition: MarkdownConfig = {
  defineNodes: [
    {
      name: 'FootnoteDefinition',
      block: true,
      composite(_cx, line) {
        // A blank line decides nothing: the note goes on when the next line is indented.
        if (line.pos === line.text.length) return true;
        if (line.indent < line.baseIndent + NOTE_INDENT) return false;
        line.moveBaseColumn(line.baseIndent + NOTE_INDENT);
        return true;
      },
    },
    { name: 'FootnoteLabel' },
  ],
  parseBlock: [
    {
      name: 'FootnoteDefinition',
      parse(cx, line) {
        const label = line.indent - line.baseIndent < NOTE_INDENT ? LABEL.exec(line.text.slice(line.pos)) : null;
        if (!label) return false;
        const from = cx.lineStart + line.pos;
        cx.startComposite('FootnoteDefinition', line.pos);
        cx.addElement(cx.elt('FootnoteLabel', from, from + label[0].trimEnd().length));
        line.moveBase(line.pos + label[0].length);
        return null;
      },
      // The definition of a note ends a paragraph, as a quote does.
      endLeaf: (_cx, line) => line.indent - line.baseIndent < NOTE_INDENT && LABEL.test(line.text.slice(line.pos)),
    },
  ],
};
