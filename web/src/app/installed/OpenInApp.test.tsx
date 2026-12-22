// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const openInApp = vi.hoisted(() => vi.fn());
vi.mock('./openApp', () => ({
  appInstalled: async () => true,
  openInApp,
  opensInApp: () => true,
  setOpensInApp: vi.fn(),
  standalone: () => false,
  startsOnLink: () => true,
}));

import { ToastProvider } from '../ui/Toast';
import { OpenLinksInApp } from './OpenInApp';

afterEach(cleanup);

it('offers a click when the browser does not let a link open the app by itself', async () => {
  render(<ToastProvider><OpenLinksInApp /></ToastProvider>);
  await vi.waitFor(() => expect(openInApp).toHaveBeenCalledTimes(1));
  openInApp.mock.calls[0][0](false);
  expect(await screen.findByText(/did not open the app by itself/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Open in app' }));
  expect(openInApp).toHaveBeenCalledTimes(2);
  openInApp.mock.calls[1][0](false);
  expect(await screen.findByText(/check that Folio may open web\+folio links/)).toBeTruthy();
});
