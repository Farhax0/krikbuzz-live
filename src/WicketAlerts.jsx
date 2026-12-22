import { useEffect, useState } from 'react';
import { api } from './api.js';

const bytes = (key) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export function WicketAlerts() {
  const supported = import.meta.env.PROD && 'serviceWorker' in navigator && 'PushManager' in window;
  const [on, setOn] = useState(false);
  const [note, setNote] = useState(null);
  useEffect(() => {
    if (supported) navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then((s) => setOn(Boolean(s)));
  }, [supported]);
  if (!supported) return null;

  async function toggle() {
    setNote(null);
    try {
      const { pushManager } = await navigator.serviceWorker.ready;
      const current = await pushManager.getSubscription();
      if (current) {
        await current.unsubscribe();
        await api('/push/unsubscribe', { method: 'POST', body: { endpoint: current.endpoint } });
        return setOn(false);
      }
      if ((await Notification.requestPermission()) !== 'granted') return setNote('Allow notifications in your browser to get wicket alerts.');
      const { key } = await api('/push/key');
      const subscription = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
      await api('/push/subscribe', { method: 'POST', body: { matchId: 'demo', subscription } });
      setOn(true);
    } catch {
      setNote("Wicket alerts couldn't be turned on in this browser.");
    }
  }
  return (
    <>
      <button className="quiet" aria-pressed={on} onClick={toggle}>{on ? 'Alerts on' : 'Wicket alerts'}</button>
      {note && <p className="toast" role="alert">{note}</p>}
    </>
  );
}
