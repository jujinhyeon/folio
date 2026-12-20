let shared: string | undefined;

export function captureShareLaunch() {
  if (location.pathname !== '/capture' || !location.hash) return;
  shared = location.hash.slice(1);
  history.replaceState(history.state, '', '/capture');
}

export function shareLaunch() {
  return shared;
}

export function clearShareLaunch() {
  shared = undefined;
}
