// @vitest-environment jsdom
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { api } from '../app/api';
import { EmbedView } from '../markdown/EmbedView';
import type { CollabSession } from './collab';
import { clearPageIndex } from './page-index';
import { SyncedBlock } from './synced-block';
import { sourceParagraph, validParagraph } from './synced-paragraph';

const docs: Y.Doc[] = [];
afterEach(() => {
  cleanup();
  for (const doc of docs.splice(0)) doc.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  clearPageIndex();
});

function Wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}><MemoryRouter>{children}</MemoryRouter></QueryClientProvider>;
}

function mount(path = 'home.md') {
  const doc = new Y.Doc();
  docs.push(doc);
  const ytext = doc.getText('content');
  ytext.insert(0, '# Title\n\nExample **text** ^sync-123\n\nOther');
  const session = { doc, ytext, undoManager: new Y.UndoManager(ytext) } as CollabSession;
  const element = <SyncedBlock session={session} space="demo" pageId="P" pagePath="home.md" path={path} id="sync-123">
    <span>Read only</span>
  </SyncedBlock>;
  return { ...render(<>{element}{element}</>, { wrapper: Wrapper }), ytext };
}

it('edits the one source in place, leaving the marker and unrelated concurrent edits intact', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ users: [], links: [] }));
  const page = mount();
  fireEvent.click(page.getAllByText('Edit synced block')[0]);
  fireEvent.change(page.getByRole('textbox'), { target: { value: 'Revised' } });
  act(() => page.ytext.insert(0, 'Intro\n\n'));
  fireEvent.click(page.getByText('Save'));
  expect(page.ytext.toString()).toBe('Intro\n\n# Title\n\nRevised ^sync-123\n\nOther');
  expect(page.getAllByText('Revised')).toHaveLength(2);
});

it('keeps a conflicting draft available without replacing the newer paragraph', () => {
  vi.stubGlobal('fetch', async () => Response.json({ users: [], links: [] }));
  const page = mount();
  fireEvent.click(page.getAllByText('Edit synced block')[0]);
  fireEvent.change(page.getByRole('textbox'), { target: { value: 'Draft' } });
  act(() => page.ytext.insert(9, 'New '));
  expect((page.getByRole('textbox') as HTMLInputElement).value).toBe('Draft');
  expect((page.getByText('Save') as HTMLButtonElement).disabled).toBe(true);
  expect(page.ytext.toString()).toContain('New Example');
});

it('does not start an editing session with viewer access on the referenced page', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ tree: [{ id: 'Q', path: 'other.md', kind: 'doc', title: 'Other' }] }));
  const role = vi.spyOn(api, 'getMyPageRole').mockResolvedValue({ role: 'viewer' });
  const page = mount('other.md');
  await waitFor(() => expect(role).toHaveBeenCalledWith('Q', undefined, expect.any(AbortSignal)));
  expect(page.queryByText('Edit synced block')).toBeNull();
  expect(page.getAllByText('Read only')).toHaveLength(2);
});

it('refuses ambiguous, nested, literal and empty sources', () => {
  const line = 'Source ^sync-abc';
  for (const body of [line + '\n\n' + line, '- ' + line, '# ' + line, '```\n\n' + line + '\n\n```', ' ^sync-abc']) {
    expect(sourceParagraph(body, 'sync-abc')).toBeNull();
  }
  for (const invalid of [' ', 'first\nsecond', '# Title', '![[Other]]', 'new ^id']) expect(validParagraph(invalid)).toBe(false);
});

it('allows a direct synced paragraph in reading mode and still stops a recursive reference', async () => {
  const fetch = vi.fn(async (_url: string) => Response.json({ id: 'P', space: 'demo', title: 'Home', path: 'home.md', markdown: 'Original' }));
  vi.stubGlobal('fetch', fetch);
  const page = render(<EmbedView pageId="P" label="Home" fragment="^sync-123" depth={1} chain={['P']} />, { wrapper: Wrapper });
  await page.findByText('Original');
  page.rerender(<EmbedView pageId="P" label="Home" fragment="^sync-123" depth={2} chain={['P', 'P']} />);
  expect(page.queryByText('Original')).toBeNull();
  expect(fetch.mock.calls.filter(call => String(call[0]).includes('/embed?'))).toHaveLength(1);
});

it('accepts blank separator lines with whitespace around a synced paragraph', () => {
  const doc = '# Title\n \nExample ^sync-123\n \nOther';
  expect(sourceParagraph(doc, 'sync-123')?.text).toBe('Example');
});

it('leaves Escape and Enter to a running composition', () => {
  vi.stubGlobal('fetch', async () => Response.json({ users: [], links: [] }));
  const page = mount();
  fireEvent.click(page.getAllByText('Edit synced block')[0]);
  const input = page.getByRole('textbox') as HTMLInputElement;
  fireEvent.change(input, { target: { value: 'Draft' } });
  fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
  expect(input.isConnected).toBe(true);
  expect(input.value).toBe('Draft');
  // False when the default action, which submits the form, is prevented.
  expect(fireEvent.keyDown(input, { key: 'Enter', isComposing: true })).toBe(false);
  expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(true);
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(input.isConnected).toBe(false);
});
