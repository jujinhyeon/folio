// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { protocolPage } from './incoming';
import { appInstalled, confirmInApp, openInApp, startsOnLink } from './openApp';

const page = '/s/team/p/one?view=doc&via=chat#chapter';
let channels: { name: string; onmessage?: (message: { data: string }) => void }[] = [];

beforeEach(() => {
  history.replaceState(null, '', page);
  vi.stubGlobal('BroadcastChannel', class {
    onmessage?: (message: { data: string }) => void;
    constructor(readonly name: string) { channels.push(this); }
    postMessage(data: string) {
      for (const other of channels) if (other !== this && other.name === this.name) other.onmessage?.({ data });
    }
    close() { channels = channels.filter((other) => other !== this); }
  });
  vi.useFakeTimers();
});

afterEach(() => {
  channels = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('finds only the app installed from this origin', async () => {
  const getInstalledRelatedApps = vi.fn().mockResolvedValue([{ platform: 'webapp', id: location.origin + '/' }]);
  vi.stubGlobal('navigator', { getInstalledRelatedApps });
  expect(await appInstalled()).toBe(true);
  getInstalledRelatedApps.mockResolvedValue([{ platform: 'webapp', id: 'https://example.com/other' }]);
  expect(await appInstalled()).toBe(false);
});

it('hands the document, its view and its heading to the app and leaves the tab open', () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const close = vi.spyOn(window, 'close').mockImplementation(() => {});
  const open = vi.spyOn(window, 'open').mockImplementation(() => null);
  const done = vi.fn();
  const follow = vi.fn();
  openInApp(done, follow);
  const target = protocolPage(follow.mock.calls[0][0]);
  expect(target).toBe('/s/team/p/one?view=doc#chapter');
  confirmInApp('/s/team/p/two');
  expect(done).not.toHaveBeenCalled();
  confirmInApp(target!);
  expect(done).toHaveBeenCalledWith(true);
  vi.runAllTimers();
  expect(done).toHaveBeenCalledOnce();
  expect(open).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

it('reports a failure only while nothing has reacted to the link', () => {
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const ignored = vi.fn();
  openInApp(ignored, vi.fn());
  vi.advanceTimersByTime(4000);
  expect(ignored).toHaveBeenCalledWith(false);
  const prompted = vi.fn();
  openInApp(prompted, vi.fn());
  focus.mockReturnValue(false);
  window.dispatchEvent(new Event('blur'));
  vi.runAllTimers();
  expect(prompted).not.toHaveBeenCalled();
});

it('goes on to the app only from a document link that came from outside Folio', () => {
  const referrer = vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://chat.example.com/');
  const type = vi.fn(() => 'navigate');
  vi.stubGlobal('performance', { getEntriesByType: () => [{ type: type() }] });
  expect(startsOnLink()).toBe(true);
  type.mockReturnValue('reload');
  expect(startsOnLink()).toBe(false);
  type.mockReturnValue('navigate');
  referrer.mockReturnValue(location.origin + '/s/team');
  expect(startsOnLink()).toBe(false);
  referrer.mockReturnValue('');
  history.replaceState(null, '', '/s/team');
  expect(startsOnLink()).toBe(false);
});
