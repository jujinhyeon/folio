import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import type { AuthState, BrowserPushConfig } from '@shared/contracts';
import { api } from '../api';
import { canRegisterOfflineReader } from '../offline/readerReady';

export function BrowserPush() {
  const account = useQueryClient().getQueryData<AuthState>(['auth', 'state'])?.user?.id;
  const { t } = useTranslation('app');
  const [config, setConfig] = useState<BrowserPushConfig>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setConfig(undefined);
    if (!account || !canRegisterOfflineReader() || !('PushManager' in window) || !('Notification' in window)) return;
    let active = true;
    void api.browserPushConfig(account).then(async (value) => {
      const registration = await navigator.serviceWorker.getRegistration('/');
      if (!registration?.pushManager) return;
      const subscription = await registration.pushManager.getSubscription();
      if (active) setConfig({ ...value, subscribed: value.subscribed && !!subscription });
    }).catch(() => {});
    return () => { active = false; };
  }, [account]);

  if (!config || !account) return null;
  async function toggle(current: BrowserPushConfig, owner: string) {
    setBusy(true);
    setFailed(false);
    try {
      if (!current.subscribed && await Notification.requestPermission() !== 'granted') throw new Error('Notification permission denied');
      const registration = await navigator.serviceWorker.getRegistration('/');
      if (!registration?.pushManager) throw new Error('Push is unavailable');
      const existing = await registration.pushManager.getSubscription();
      if (current.subscribed) {
        await api.removeBrowserPush(owner);
        await existing?.unsubscribe();
      } else {
        const subscription = existing ?? await registration.pushManager.subscribe({
          userVisibleOnly: true, applicationServerKey: current.publicKey,
        });
        const { keys } = subscription.toJSON();
        if (!keys?.auth || !keys.p256dh) throw new Error('Missing subscription keys');
        await api.enableBrowserPush(owner, { endpoint: subscription.endpoint, keys: { auth: keys.auth, p256dh: keys.p256dh } });
      }
      setConfig({ ...current, subscribed: !current.subscribed });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" className="w-full rounded px-2.5 py-2 text-left text-sm text-blue-600 hover:bg-neutral-100 dark:text-blue-400 dark:hover:bg-neutral-800"
        disabled={busy} onClick={() => void toggle(config, account)}>
        {t(config.subscribed ? 'offline.reader.pushOff' : 'offline.reader.pushOn')}
      </button>
      {failed && <p className="px-2.5 py-1 text-sm" role="alert">{t('offline.reader.pushError')}</p>}
    </>
  );
}
