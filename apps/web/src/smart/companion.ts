import { useSyncExternalStore } from 'react';

export type Alert = {
  id: string;
  date: string;
  amount: number;
  direction: 'in' | 'out';
  description: string;
  source: string;
  app: string;
  mask: string;
  merchant: string;
  eligible: boolean;
  needsReview?: boolean;
  reference?: string;
};
type Rule = Pick<Alert, 'source' | 'app' | 'direction' | 'mask' | 'merchant'> & {
  key: string;
  limit: number;
  account: string;
  category: string;
};
type Status = {
  access: boolean;
  enabled: boolean;
  lastDetected?: number;
  connected?: boolean;
  owner: string;
  sources: string[];
  pending: Alert[];
  scheduled: number;
  rules: Rule[];
  recent: string[];
  full: boolean;
  balances: Record<string, { date: string; amount: number; id: string }>;
};
export const native = navigator.userAgent.includes('FolioSmartAndroid/1');
let port: MessagePort | undefined;
let owner: string | undefined;
let current: Status | undefined;
const listeners = new Set<() => void>();
function publish(status?: Status) {
  current = status;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function usePhone() {
  return useSyncExternalStore(subscribe, () => current);
}
export function send(action: string, fields: Record<string, unknown> = {}) {
  port?.postMessage(JSON.stringify({ action, owner, ...fields }));
}
export function bindPhone(key: string) {
  if (!native || key === owner) return;
  owner = key;
  publish();
  send(key ? 'bind' : 'logout');
}
// The app transfers a private port only to the top-level Smart origin.
// No JavaScript interface or general-purpose native API is exposed.
if (native)
  window.addEventListener('message', (e) => {
    if (e.data !== 'folio-android-v1' || !e.ports[0] || (e.source && e.source !== window)) return;
    port?.close();
    port = e.ports[0];
    port.onmessage = (event: MessageEvent<string>) => {
      const status: Status = JSON.parse(event.data);
      if (owner && status.owner === owner) publish(status);
    };
    if (owner !== undefined) send(owner ? 'bind' : 'logout');
  });
