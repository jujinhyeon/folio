// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import * as Y from 'yjs';
import type { CreatePageBody } from '@shared/contracts';
import { api } from '../api';
import { ToastProvider } from '../ui/Toast';
import ImportPage from './ImportPage';
import { captureShareLaunch, shareLaunch } from './shareLaunch';
import { InstallItem, InstallNotice } from './InstallItem';
import { importedPage, protocolPage, readMarkdown, sharedText } from './incoming';
import i18next from 'i18next';

beforeEach(async () => {
  await i18next.changeLanguage('en');
  vi.spyOn(api, 'listSpaces').mockResolvedValue({ spaces: [
    { slug: 'team', name: 'Team', myRole: 'editor', pageCount: 0 },
    { slug: 'other', name: 'Other', myRole: 'viewer', pageCount: 0 },
  ] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function pageText({ ydocState }: CreatePageBody): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Uint8Array.from(atob(ydocState!), (char) => char.charCodeAt(0)));
  return doc.getText('content').toString();
}

function open(path: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/capture" element={<ImportPage />} />
          <Route path="/open-markdown" element={<ImportPage />} />
          <Route path="/s/team/p/new" element={<div>Created</div>} />
          <Route path="/" element={<div>Home</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('treats shared HTML as text and waits for a writable destination and explicit confirmation', async () => {
  const create = vi.spyOn(api, 'createPage').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ id: 'new' } as Awaited<ReturnType<typeof api.createPage>>);
  history.replaceState({}, '', '/capture#title=Read&text=%3Cscript%3E&url=https%3A%2F%2Fexample.com');
  captureShareLaunch();
  expect(location.hash).toBe('');
  open('/capture');
  expect(shareLaunch()).toBeUndefined();
  expect(screen.getByText('Read').closest('.ph-mask.ph-no-capture')).toBeTruthy();
  expect(screen.getByText('<script> https://example.com')).toBeTruthy();
  expect(document.querySelector('script')).toBeNull();
  const button = screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'team' } });
  expect(screen.queryByText('Other')).toBeNull();
  expect(create).not.toHaveBeenCalled();
  fireEvent.click(button);
  await screen.findByRole('alert');
  fireEvent.click(button);
  await screen.findByText('Created');
  const [body] = create.mock.calls[0];
  expect(create.mock.calls[1][0]).toEqual(body);
  expect(body).toMatchObject({ space: 'team', kind: 'doc', title: 'Read' });
  expect(pageText(body)).toBe('# Read\n\n<script>\n\nhttps://example.com');
});

it.each([
  // [file name, content, title shown, body of the created page]
  ['Trip notes (May).md', 'Pack light.\n', 'Trip notes (May)', '# Trip notes (May)\n\nPack light.\n'],
  ['guide.md', 'Setup\n\n```sh\n# install\n```\n', 'guide', '# guide\n\nSetup\n\n```sh\n# install\n```\n'],
  ['tagged.md', '---\ntags: [team]\n---\n\nText\n', 'tagged', '---\ntags: [team]\n---\n# tagged\n\nText\n'],
  ['named.md', '---\ntitle: Weekly plan\n---\nText\n', 'Weekly plan', '---\ntitle: Weekly plan\n---\nText\n'],
  ['plan.md', 'Intro\n\n# Weekly plan\n', 'Weekly plan', 'Intro\n\n# Weekly plan\n'],
])('creates the page of %s under the title it showed', async (name, content, title, body) => {
  const incoming = await readMarkdown({ name, size: content.length, arrayBuffer: async () => new TextEncoder().encode(content).buffer } as File);
  expect(incoming.title).toBe(title);
  expect(pageText(importedPage('team', incoming))).toBe(body);
});

it('names a shared page by its own heading, and does not repeat a title shared without text', () => {
  expect(sharedText('title=Read&text=%23+Reading+list%0A%0AOne')?.title).toBe('Reading list');
  expect(pageText(importedPage('team', sharedText('title=Read+later')!))).toBe('# Read later\n');
});

it('previews a launched Markdown file and discards it on cancel', async () => {
  const create = vi.spyOn(api, 'createPage');
  const content = '# Opening\n\nA local file.';
  const file = { name: 'notes.md', size: content.length, arrayBuffer: async () => new TextEncoder().encode(content).buffer };
  const setConsumer = vi.fn();
  vi.stubGlobal('launchQueue', { setConsumer });
  open('/open-markdown');
  await waitFor(() => expect(setConsumer).toHaveBeenCalled());
  setConsumer.mock.calls[0][0]({ files: [{ getFile: async () => file }] });
  await screen.findByText('Opening');
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await screen.findByText('Home');
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  expect(create).not.toHaveBeenCalled();
});

it('rejects invalid files before reading them', async () => {
  await expect(readMarkdown({ name: 'ignored.exe', size: 8 } as File)).rejects.toThrow('Invalid Markdown file');
  await expect(readMarkdown({ name: 'large.md', size: 10_000_000 } as File)).rejects.toThrow('Invalid Markdown file');
});

it('routes only web+folio page references to local document paths', () => {
  expect(protocolPage('web+folio:/s/team/p/doc-123')).toBe('/s/team/p/doc-123');
  expect(protocolPage('web+folio:/s/team/p/doc-123?thread=t1#chapter')).toBe('/s/team/p/doc-123?thread=t1#chapter');
  for (const url of ['https://example.com', 'web+folio://example.com/s/x/p/y', 'web+folio:/s/../p/doc',
    'web+folio:/s/x/p/%2F%2Fevil', 'web+folio:/s/x/p/%', 'web+folio:/s/x/p/doc?return=/admin']) {
    expect(protocolPage(url)).toBeUndefined();
  }
});

it('offers the installation event once in the user menu', () => {
  const prompt = vi.fn(async () => {});
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(prompt).not.toHaveBeenCalled();
  render(<ToastProvider><InstallItem close={() => {}} /></ToastProvider>);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Install Folio' }));
  expect(prompt).toHaveBeenCalledOnce();
  expect(screen.queryByRole('menuitem')).toBeNull();
});

it('offers installation without opening the menu and consumes the prompt once', () => {
  render(<ToastProvider><InstallNotice /><InstallItem close={() => {}} /></ToastProvider>);
  const prompt = vi.fn(async () => ({ outcome: 'accepted' }));
  fireEvent(window, Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt }));
  expect(prompt).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Install Folio' }));
  expect(prompt).toHaveBeenCalledOnce();
  expect(screen.queryByRole('menuitem')).toBeNull();
  expect(screen.queryByRole('complementary')).toBeNull();
});

it('shows iOS instructions only outside the installed app', () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone');
  const { unmount } = render(<ToastProvider><InstallNotice /></ToastProvider>);
  expect(screen.getByText(/Add to Home Screen/)).toBeTruthy();
  unmount();
  vi.stubGlobal('navigator', { userAgent: 'iPhone', standalone: true });
  render(<ToastProvider><InstallNotice /></ToastProvider>);
  expect(screen.queryByRole('complementary')).toBeNull();
});

it('withdraws a pending offer when another window launches the installed app', () => {
  window.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt: vi.fn() }));
  render(<ToastProvider><InstallNotice /></ToastProvider>);
  expect(screen.getByRole('complementary')).toBeTruthy();
  fireEvent(window, new StorageEvent('storage', { key: 'folio:app-installed', newValue: '1' }));
  expect(screen.queryByRole('complementary')).toBeNull();
});

it('keeps the menu available after dismissal until installation completes', () => {
  const prompt = vi.fn();
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt });
  window.dispatchEvent(event);
  const tree = <ToastProvider><InstallNotice /><InstallItem close={() => {}} /></ToastProvider>;
  const { unmount } = render(tree);
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  unmount();
  render(tree);
  expect(screen.queryByRole('complementary')).toBeNull();
  expect(screen.getByRole('menuitem', { name: 'Install Folio' })).toBeTruthy();
  expect(prompt).not.toHaveBeenCalled();
  act(() => { window.dispatchEvent(new Event('appinstalled')); });
  expect(screen.queryByRole('menuitem')).toBeNull();
});
