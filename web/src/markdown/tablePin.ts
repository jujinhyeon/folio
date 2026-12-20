const PIN_KEY_PREFIX = 'folio:tablePin:v2:';

/** Height above which a table gets its own inner scroller. Mirrored by the CSS
 * `max-height: 70vh` in markdown.css / editor.css. */
export const TABLE_MAX_HEIGHT_VH = 70;

export function readPinnedTables(pageId: string): Set<number> {
  if (!pageId) return new Set();
  try {
    const raw = localStorage.getItem(PIN_KEY_PREFIX + pageId);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? new Set(parsed.filter((v): v is number => typeof v === 'number')) : new Set();
  } catch {
    return new Set();
  }
}

export function writePinnedTables(pageId: string, indices: ReadonlySet<number>): void {
  if (!pageId) return;
  try {
    if (indices.size === 0) localStorage.removeItem(PIN_KEY_PREFIX + pageId);
    else localStorage.setItem(PIN_KEY_PREFIX + pageId, JSON.stringify(Array.from(indices)));
  } catch {
    // The choice just won't outlive this session.
  }
}

export function isTablePinned(pageId: string, index: number): boolean {
  return readPinnedTables(pageId).has(index);
}

export function saveTablePin(pageId: string, index: number, pinned: boolean): void {
  const indices = readPinnedTables(pageId);
  if (pinned) indices.add(index);
  else indices.delete(index);
  writePinnedTables(pageId, indices);
}
