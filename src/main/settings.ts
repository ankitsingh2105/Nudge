/** Per-machine app settings, stored as JSON in userData. */
import { JsonStore } from './store';
import { POLL_SECONDS_DEFAULT } from '../shared/config';
import { cleanNewsTimes } from '../shared/news-core';
import { NEWS_SOURCES } from '../shared/types';
import type { AppSettings, NewsSource } from '../shared/types';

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
  newsAlarm: true,
  newsTimes: ['09:30'],
  newsSources: { hackernews: true, reddit: true, github: true, googlenews: true, rss: true },
};

const store = new JsonStore<{ settings?: AppSettings }>('nudge-settings');

/** Every source with a yes/no: a source added in a later version starts on. */
function sourcesOf(value: unknown): Record<NewsSource, boolean> {
  const saved = (value ?? {}) as Partial<Record<NewsSource, unknown>>;
  const out = { ...DEFAULT_SETTINGS.newsSources };
  for (const s of NEWS_SOURCES) if (typeof saved[s] === 'boolean') out[s] = saved[s] as boolean;
  return out;
}

export function getSettings(): AppSettings {
  const saved = store.get('settings') ?? ({} as Partial<AppSettings>);
  return { ...DEFAULT_SETTINGS, ...saved, newsSources: sourcesOf(saved.newsSources) };
}

export function setSettings(patch: Partial<AppSettings>): AppSettings {
  // The renderer is not trusted with the shape of the news schedule: times are re-checked here.
  const checked = { ...patch };
  if (patch.newsTimes !== undefined) checked.newsTimes = cleanNewsTimes(patch.newsTimes);
  if (patch.newsSources !== undefined) checked.newsSources = sourcesOf({ ...getSettings().newsSources, ...patch.newsSources });
  const next = { ...getSettings(), ...checked };
  store.set('settings', next);
  return next;
}
