/**
 * What names a document: its first H1. Shared so the import dialog (web/src/app/installed/incoming.ts)
 * shows the title the server will give the page.
 */
import { inlineMarkdownToPlainText } from './inlineText.js';

// `\r?`: a CRLF file's lines keep their "\r" here (bodies are split on "\n"),
// and `# Title\r` read as no heading at all — the page was titled by its file
// name until an open normalized the text, and the "new" H1 then auto-renamed the file.
export const H1_RE = /^#[ \t]+(.+?)[ \t]*#*[ \t]*\r?$/;
const FENCE_RE = /^(```+|~~~+)/;

/** Line index of the first true ATX H1 (single '#'), skipping fenced code blocks. -1 if none. */
export function findH1LineIndex(lines: string[]): number {
  let inFence = false;
  let fenceMarker = '';
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const fenceMatch = FENCE_RE.exec(trimmed);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceMarker = fenceMatch[1][0];
      } else if (trimmed.startsWith(fenceMarker)) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;
    const m = H1_RE.exec(lines[i]);
    if (m && m[1].trim()) return i;
  }
  return -1;
}

/**
 * The page title: the first H1, as plain text. The heading's markdown is
 * resolved (`# ==Q4=={.green} **goals**` is "Q4 goals", `:status[x]` is "x",
 * `[a](u)` is "a"; shared/inlineText.ts), so the tree, tabs, search and the
 * space name show words instead of syntax — the file itself keeps the markup
 * and `replaceFirstH1` still writes whatever title it is given. A title with
 * no markup character is returned untouched.
 */
export function extractH1(body: string): string | null {
  const lines = body.split('\n');
  const idx = findH1LineIndex(lines);
  return idx === -1 ? null : inlineMarkdownToPlainText(H1_RE.exec(lines[idx])![1].trim());
}
