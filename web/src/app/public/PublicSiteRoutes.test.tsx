// @vitest-environment jsdom
/**
 * Host mode: a site on its own subdomain / custom domain answers at "/" and "/p/:id", and the URLs
 * people may have copied from the main host or from inside the app are forwarded there.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import i18next from 'i18next';
import type { PublicSiteInfo } from '@shared/contracts';
import { api } from '../api';

vi.mock('../../markdown', () => ({
  Markdown: ({ markdown }: { markdown: string }) => <div data-testid="markdown-body">{markdown}</div>,
}));

const { PublicHostRoutes, PublicPathRoutes } = await import('./PublicSiteRoutes');

beforeAll(async () => {
  await i18next.changeLanguage('en');
});

afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const SITE: PublicSiteInfo = {
  space: 'docs',
  name: 'Docs',
  allowDownload: false,
  allowAssistant: false,
  mode: 'host',
  homePageId: 'p1',
  instanceUrl: 'https://folio.example.com',
  title: null,
  tagline: null,
  lang: null,
  logoUrl: null,
  faviconUrl: null,
  cssUrl: null,
  canonicalBase: 'https://docs.example.com',
  indexing: true,
  landing: 'home',
  sidebar: true,
  theme: null,
  nav: [],
};

function stubFetch(site = SITE) {
  const fetchMock = vi.fn((input: unknown) => {
    const url = String(input);
    const body =
      url === '/api/public/site' || url === '/api/public/spaces/docs'
        ? structuredClone(site)
        : url === '/api/public/spaces/docs/tree'
          ? { tree: [] }
          : /\/pages\/(p\d)$/.test(url)
            ? { spaceName: 'Docs', page: { id: url.slice(-2), space: 'docs', path: 'x.md', kind: 'doc', title: 'Page', order: 0, status: 'published', updatedAt: '', markdown: `body of ${url.slice(-2)}` } }
            : undefined;
    return Promise.resolve(
      body === undefined
        ? { ok: false, status: 404, statusText: '', json: () => Promise.resolve({ error: 'not found' }) }
        : { ok: true, status: 200, statusText: '', json: () => Promise.resolve(body) },
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function Where() {
  const { pathname, search, hash } = useLocation();
  return <div data-testid="where">{pathname + search + hash}</div>;
}

/** Exposes the router's navigate() so a test can move between URLs without a full re-render. */
let navigateTo: (to: string) => void = () => {};
function Nav() {
  const navigate = useNavigate();
  navigateTo = (to) => void navigate(to);
  return null;
}

function renderAt(path: string, element: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        {element}
        <Where />
        <Nav />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('PublicHostRoutes', () => {
  it('serves the home at "/" and a page at "/p/:id"', async () => {
    const fetchMock = stubFetch();
    const { unmount } = renderAt('/', <PublicHostRoutes slug="docs" />);
    await waitFor(() => expect(screen.getByTestId('markdown-body').textContent).toBe('body of p1'));
    expect(fetchMock).toHaveBeenCalledWith('/api/public/site', expect.anything());
    unmount();

    renderAt('/p/p2', <PublicHostRoutes slug="docs" />);
    await waitFor(() => expect(screen.getByTestId('markdown-body').textContent).toBe('body of p2'));
  });

  it('opens posts in host and path mode and preserves the fragment when normalizing an old ID link', async () => {
    stubFetch({ ...SITE, postSlugs: { p2: 'introduction' } });
    for (const [from, to, view] of [
      ['/posts/introduction', '/posts/introduction', <PublicHostRoutes slug="docs" />],
      ['/public/docs/posts/introduction', '/public/docs/posts/introduction', <PublicPathRoutes />],
      ['/p/p2?q=1#details', '/posts/introduction?q=1#details', <PublicHostRoutes slug="docs" />],
    ] as const) {
      const { unmount } = renderAt(from, view);
      await waitFor(() => expect(screen.getByTestId('markdown-body').textContent).toBe('body of p2'));
      expect(screen.getByTestId('where').textContent).toBe(to);
      unmount();
    }
  });

  it('looks up a newly published slug again and decodes exactly one URL segment', async () => {
    const site = { ...SITE, postSlugs: {} as Record<string, string> };
    const fetch = stubFetch(site);
    const slug = 'literal%2F #?';
    const path = '/posts/' + encodeURIComponent(slug);
    renderAt(path, <PublicHostRoutes slug="docs" />);
    await screen.findByText(/page.*moved/i);
    act(() => navigateTo('/'));
    await screen.findByTestId('markdown-body');
    site.postSlugs.p2 = slug;
    act(() => navigateTo(path));
    await waitFor(() => expect(screen.getByTestId('markdown-body').textContent).toBe('body of p2'));
    expect(fetch.mock.calls.filter(([url]) => url === '/api/public/site').length).toBeGreaterThanOrEqual(3);
  });

  it('shows a missing post without loading the home page', async () => {
    const fetch = stubFetch({ ...SITE, postSlugs: {} });
    renderAt('/posts/unknown', <PublicHostRoutes slug="docs" />);
    expect(await screen.findByText(/page.*moved|page.*deleted/i)).toBeTruthy();
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/pages/p1'))).toBe(false);
  });

  it('keeps the site view mounted when moving between the home and a page, so only the page body changes', async () => {
    stubFetch();
    renderAt('/', <PublicHostRoutes slug="docs" />);
    await waitFor(() => expect(screen.getByTestId('markdown-body').textContent).toBe('body of p1'));
    // The header search lives in the site view: its button is the same node across navigations, and so is a half-typed query in its dialog.
    const searchButton = screen.getByRole('button', { name: 'Search this site' });
    fireEvent.click(searchButton);
    const search = screen.getByRole('searchbox') as HTMLInputElement;
    fireEvent.change(search, { target: { value: 'half-typed' } });

    act(() => navigateTo('/p/p2'));
    await waitFor(() => expect(screen.getByTestId('markdown-body').textContent).toBe('body of p2'));
    expect(screen.getByRole('button', { name: 'Search this site' })).toBe(searchButton);
    expect(screen.getByRole('searchbox')).toBe(search);
    expect(search.value).toBe('half-typed');

    act(() => navigateTo('/'));
    await waitFor(() => expect(screen.getByTestId('markdown-body').textContent).toBe('body of p1'));
    expect(screen.getByRole('button', { name: 'Search this site' })).toBe(searchButton);
    expect(screen.getByRole('searchbox')).toBe(search);
  });

  it('lays the shell out the same on the site\'s own host: search in the header, Space home and the footer links in the left column', async () => {
    stubFetch();
    renderAt('/', <PublicHostRoutes slug="docs" />);
    await waitFor(() => expect(screen.getByTestId('markdown-body').textContent).toBe('body of p1'));

    expect(within(screen.getByRole('banner')).getByRole('button', { name: 'Search this site' })).toBeTruthy();
    const side = screen.getByRole('complementary', { name: 'Docs' });
    expect(within(side).getByRole('link', { name: 'Space home' }).getAttribute('href')).toBe('/');
    expect(within(side).getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('https://folio.example.com/s/docs/p/p1?signin=1');
    expect(within(side).getByRole('link', { name: 'Powered by Folio' }).getAttribute('href')).toBe('https://foliowiki.online');
  });

  it('forwards /public/<slug>/… and /s/<slug>/… to the host-mode URLs, keeping the query', async () => {
    stubFetch();
    const cases: [string, string][] = [
      ['/public/docs', '/'],
      ['/public/docs/p/p2', '/p/p2'],
      ['/public/docs/p/p2?row=r1', '/p/p2?row=r1'],
      ['/s/docs', '/'],
      ['/s/docs/p/p2', '/p/p2'],
      ['/s/other/p/p2', '/'],
      ['/nowhere/at/all', '/'],
    ];
    for (const [from, to] of cases) {
      const { unmount } = renderAt(from, <PublicHostRoutes slug="docs" />);
      await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(to));
      unmount();
    }
  });
});

describe('a blog site', () => {
  const BLOG: PublicSiteInfo = { ...SITE, theme: 'dark', postSlugs: { p2: 'two', p3: 'three' } };
  const body = () => screen.queryByTestId('markdown-body')?.textContent;

  /** Answers of `answer` wait for release(), like a network round trip. */
  function holdable(answer: ReturnType<typeof stubFetch>) {
    let gate: Promise<void> | undefined;
    let release = () => {};
    const held = vi.fn(async (input: unknown) => {
      await gate;
      return answer(input);
    });
    vi.stubGlobal('fetch', held);
    return {
      calls: () => held.mock.calls.length,
      hold: () => { gate = new Promise((resolve) => { release = resolve; }); },
      release: () => act(async () => { gate = undefined; release(); }),
    };
  }

  it('keeps the site view and its pinned theme while the next post loads', async () => {
    const net = holdable(stubFetch(BLOG));
    renderAt('/', <PublicHostRoutes slug="docs" />);
    await waitFor(() => expect(body()).toBe('body of p1'));
    const searchButton = screen.getByRole('button', { name: 'Search this site' });
    for (const [path, text] of [['/posts/two', 'body of p2'], ['/posts/three', 'body of p3']]) {
      net.hold();
      act(() => navigateTo(path));
      expect(document.documentElement.dataset.theme).toBe('dark');
      expect(searchButton.isConnected).toBe(true);
      await net.release();
      await waitFor(() => expect(body()).toBe(text));
    }
    expect(searchButton.isConnected).toBe(true);
  });

  it('says that a post is missing only after the server was asked again', async () => {
    const net = holdable(stubFetch(BLOG));
    renderAt('/', <PublicHostRoutes slug="docs" />);
    await waitFor(() => expect(body()).toBe('body of p1'));
    net.hold();
    act(() => navigateTo('/posts/unknown'));
    expect(screen.getByRole('main').textContent).toBe('Loading…');
    await net.release();
    expect(await screen.findByText(/page.*moved/i)).toBeTruthy();
  });

  it('keeps the post on screen while a return to the tab rechecks it, and drops it once it is withdrawn', async () => {
    const answers = stubFetch(BLOG);
    const net = holdable(answers);
    renderAt('/posts/two', <PublicHostRoutes slug="docs" />);
    await waitFor(() => expect(body()).toBe('body of p2'));
    const article = screen.getByTestId('markdown-body');
    const comeBack = async () => {
      const before = net.calls();
      act(() => { focusManager.setFocused(false); focusManager.setFocused(true); });
      await waitFor(() => expect(net.calls()).toBeGreaterThan(before));
      await act(() => new Promise((resolve) => { setTimeout(resolve, 20); }));
    };

    net.hold();
    await comeBack();
    expect(article.isConnected).toBe(true);
    await net.release();

    answers.mockRejectedValue(new TypeError('Network unavailable'));
    await comeBack();
    expect(article.isConnected).toBe(true);

    answers.mockImplementation((input) => Promise.resolve(String(input) === '/api/public/site'
      ? { ok: true, status: 200, statusText: '', json: () => Promise.resolve({ ...BLOG, postSlugs: { p3: 'three' } }) }
      : { ok: false, status: 404, statusText: '', json: () => Promise.resolve({ error: 'not found' }) }));
    await comeBack();
    expect(await screen.findByText(/page.*moved/i)).toBeTruthy();
    expect(article.isConnected).toBe(false);
  });
});

describe('PublicPathRoutes', () => {
  it('serves /public/<slug>/p/<id> from the anonymous route of that slug', async () => {
    const fetchMock = stubFetch();
    renderAt('/public/docs/p/p2', <PublicPathRoutes />);
    await waitFor(() => expect(screen.getByTestId('markdown-body').textContent).toBe('body of p2'));
    expect(fetchMock).toHaveBeenCalledWith('/api/public/spaces/docs', expect.anything());
  });

  it('opens a base page on its own first view after a view was picked in another base', async () => {
    stubFetch();
    vi.spyOn(api, 'getPublicPage').mockImplementation(async (_space, id) => ({
      spaceName: 'Docs', page: { id, space: 'docs', path: `${id}.base`, kind: 'base', title: id, order: 0, status: 'published', updatedAt: '' },
    }));
    const run = vi.spyOn(api, 'publicBasePage').mockImplementation(async (_space, _id, { view = 'All' }) => ({
      views: [{ name: 'All', type: 'table', supported: true }, { name: 'Done', type: 'table', supported: true }], view, layout: 'table', columns: [], rows: [], total: 0, offset: 0, limit: 50, truncated: false, warnings: [],
    }));
    renderAt('/public/docs/p/first', <PublicPathRoutes />);
    await screen.findByRole('button', { name: 'Done' });
    act(() => navigateTo('/public/docs/p/second'));
    await waitFor(() => expect(run).toHaveBeenLastCalledWith('docs', 'second', expect.objectContaining({ view: undefined })));
    fireEvent.click(await screen.findByRole('button', { name: 'Done' }));
    await waitFor(() => expect(run).toHaveBeenLastCalledWith('docs', 'second', expect.objectContaining({ view: 'Done' })));

    run.mockClear();
    act(() => navigateTo('/public/docs/p/first')); // still cached
    await waitFor(() => expect(run).toHaveBeenCalled());
    expect(run.mock.calls.map(([, id, { view }]) => [id, view])).toEqual([['first', undefined]]);
  });

  it('answers a bare /public with the "not public" page, not a blank screen', async () => {
    stubFetch();
    renderAt('/public', <PublicPathRoutes />);
    expect(await screen.findByRole('heading', { name: 'This space is not public' })).toBeTruthy();
  });
});
