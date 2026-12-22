/**
 * The `rel` of a link that opens a tab. A page of this Folio is told where the reader came from: without it a tab
 * looks like one opened from outside, which can hand the document to the installed app (installed/openApp.ts).
 */
export function newTabRel(href: string): string {
  try {
    if (new URL(href, location.origin).origin === location.origin) return 'noopener';
  } catch { /* Not an address. */ }
  return 'noopener noreferrer';
}
