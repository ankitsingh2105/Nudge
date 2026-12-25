/** Per-machine app settings, stored as JSON in userData. */
import { JsonStore } from './store';
import { POLL_SECONDS_DEFAULT } from '../shared/config';
import type { AppSettings } from '../shared/types';

export type { AppSettings };

export const DEFAULT_SETTINGS: AppSettings = {
  pollSeconds: POLL_SECONDS_DEFAULT,
  sound: false,
  ringOnAlert: true,
  osNotification: true,
  theme: 'dark',
  launchAtLogin: false,
  meetingAlarm: true,
  meetingLeadMin: 1,
  trendingReminder: true,
  themeColor: 'green',
  botColor: 'green',
  mutedSlackChannels: [],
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
