import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch } from '../settings/Switch';
import { useToast } from '../ui/Toast';
import { appInstalled, openInApp, opensInApp, setOpensInApp, standalone, startsOnLink } from './openApp';
import './i18n/register';

const arrivedOnLink = typeof window !== 'undefined' && startsOnLink();
let handled = false;

/** The app takes the focus, so a message shown at once would be gone when the reader is back in the tab. */
function whenBack(show: () => void) {
  if (document.hasFocus()) show();
  else window.addEventListener('focus', show, { once: true });
}

export function useOpenInApp() {
  const { t } = useTranslation('installed');
  const toast = useToast();
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let active = true;
    if (!standalone()) void appInstalled().then((installed) => { if (active) setAvailable(installed); });
    return () => { active = false; };
  }, []);
  function open(byItself = false) {
    openInApp((opened) => {
      // Chromium lets a page start the app without a click only once until the reader's next input.
      if (!opened && byItself) return toast(t('openBlocked'), 'info', { label: t('open'), onClick: () => open() });
      if (!opened) return toast(t('openFailed'));
      whenBack(() => toast(t('opened'), 'info', opensInApp() ? undefined : { label: t('always'), onClick: () => setOpensInApp(true) }));
    });
  }
  return { available, open: () => open(), openByItself: () => open(true), label: t('open') };
}

/** With the setting on, a document link that starts a browser tab goes on to the app. */
export function OpenLinksInApp() {
  const { available, openByItself } = useOpenInApp();
  const latest = useRef(openByItself);
  latest.current = openByItself;
  useEffect(() => {
    if (!available || handled || !arrivedOnLink || !opensInApp()) return;
    handled = true;
    latest.current();
  }, [available]);
  return null;
}

export function OpenInAppSetting() {
  const { t } = useTranslation('installed');
  const [installed, setInstalled] = useState(standalone);
  const [on, setOn] = useState(opensInApp);
  useEffect(() => {
    let active = true;
    void appInstalled().then((found) => { if (active && found) setInstalled(true); });
    return () => { active = false; };
  }, []);
  if (!installed) return null;
  return <Switch checked={on} label={t('always')} hint={t('alwaysHint')} onChange={(next) => {
    setOpensInApp(next);
    setOn(next);
  }} />;
}
