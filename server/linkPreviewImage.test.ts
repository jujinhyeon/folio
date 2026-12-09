import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import { renderLinkPreviewImage } from './linkPreviewImage.js';
import type { PageIndexEntry } from './storage.js';

const hasCjkFont = ['/usr/share/fonts/noto/NotoSansCJK-Regular.ttc', '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', '/System/Library/Fonts/AppleSDGothicNeo.ttc'].some(existsSync);

it.skipIf(!hasCjkFont)('draws Korean letters, not one box for every letter', async () => {
  const render = (id: string, title: string) =>
    renderLinkPreviewImage({ id, title, kind: 'doc', body: '', updatedAt: '2026-01-01T00:00:00.000Z' } as PageIndexEntry);
  const [one, other] = [await render('A', '가나'), await render('B', '다라')];
  expect(one).toBeDefined();
  expect(one!.equals(other!)).toBe(false);
});
