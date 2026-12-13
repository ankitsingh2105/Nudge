/** Per-machine app settings, stored as JSON in userData. */
import { JsonStore } from './store';
import { POLL_SECONDS_DEFAULT } from '../shared/config';

export interface AppSettings {
  pollSeconds: number;
  sound: boolean;
  ringOnAlert: boolean;
  osNotification: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  pollSeconds: POLL_SECONDS_DEFAULT,
  sound: false,
  ringOnAlert: true,
  osNotification: true,
};

const store = new JsonStore<{ settings?: AppSettings }>('pulse-settings');

export function getSettings(): AppSettings {
  return { ...DEFAULT_SETTINGS, ...(store.get('settings') ?? {}) };
}

export function setSettings(patch: Partial<AppSettings>): AppSettings {
  const next = { ...getSettings(), ...patch };
  store.set('settings', next);
  return next;
}
