/** Settings: poll interval, sound, ring-on-new, OS notifications, and the way in to every account. Terminal style. */
import { AiSettings } from './AiSettings';
import { useEffect, useState } from 'react';
import type { AppSettings, CalendarState } from '../../shared/types';
import { POLL_SECONDS_FLOOR } from '../../shared/config';
import { useIsMac } from './platform';
import { asColor, COLOR_NAMES, COLORS, type ColorName } from '../../shared/colors';

function Swatches({ value, onPick }: { value: ColorName; onPick: (c: ColorName) => void }) {
  return (
    <span className="pulse-swatches">
      {COLOR_NAMES.map((c) => (
        <button
          key={c}
          type="button"
          className={`pulse-swatch ${c === value ? 'is-on' : ''}`}
          style={{ background: COLORS[c].bot }}
          aria-label={c}
          aria-pressed={c === value}
          title={c}
          onClick={() => onPick(c)}
        />
      ))}
    </span>
  );
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" className={`pulse-toggle ${on ? '' : 'is-off'}`} onClick={() => onChange(!on)}>
      {on ? '[x]' : '[ ]'}
    </button>
  );
}

export function Settings({
  onClose,
  onManage,
  onCalendar,
  onThemeColor,
}: {
  /** The panel's accent colour was changed; apply it now. */
  onThemeColor: (c: ColorName) => void;
  onClose: () => void;
  onManage: () => void;
  /** Go to the calendar tab, where the calendar is connected. */
  onCalendar: () => void;
}) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [info, setInfo] = useState<{ packaged: boolean; version: string; hotkey: string } | null>(null);
  const [calendar, setCalendar] = useState<CalendarState | null>(null);
  const isMac = useIsMac();

  useEffect(() => {
    void window.pulse.settings.get().then(setSettings);
    void window.pulse.app.info().then(setInfo);
    void window.pulse.calendar.get().then(setCalendar);
  }, []);

  if (settings === null) return <div className="pulse-settings" />;

  function update(patch: Partial<AppSettings>) {
    setSettings((prev) => (prev === null ? prev : { ...prev, ...patch }));
    void window.pulse.settings.set(patch);
  }

  return (
    <div className="pulse-settings">
      <div className="pulse-settings__group">notifications</div>
      <label className="pulse-set-row">
        <span>check every</span>
        <select
          value={settings.pollSeconds}
          onChange={(e) => update({ pollSeconds: Math.max(POLL_SECONDS_FLOOR, Number(e.target.value)) })}
        >
          <option value={15}>15s</option>
          <option value={20}>20s</option>
          <option value={30}>30s</option>
          <option value={60}>1m</option>
        </select>
      </label>
      <div className="pulse-set-row">
        <span>{isMac ? 'macos notifications' : 'windows notifications'}</span>
        <Toggle on={settings.osNotification} onChange={(v) => update({ osNotification: v })} />
      </div>
      <div className="pulse-set-row">
        <span>sound</span>
        <Toggle on={settings.sound} onChange={(v) => update({ sound: v })} />
      </div>
      <div className="pulse-set-row">
        <span>wave the badge</span>
        <Toggle on={settings.ringOnAlert} onChange={(v) => update({ ringOnAlert: v })} />
      </div>

      <div className="pulse-settings__group">colours</div>
      <div className="pulse-set-row">
        <span>theme colour</span>
        <Swatches
          value={asColor(settings.themeColor)}
          onPick={(c) => {
            update({ themeColor: c });
            onThemeColor(c);
          }}
        />
      </div>
      <div className="pulse-set-row">
        <span>bot colour</span>
        <Swatches value={asColor(settings.botColor)} onPick={(c) => update({ botColor: c })} />
      </div>

      <div className="pulse-settings__group">muted slack channels</div>
      {(settings.mutedSlackChannels ?? []).length === 0 ? (
        <div className="pulse-set-row">
          <span className="pulse-muted">none — press [m] mute on a message to turn its channel off</span>
        </div>
      ) : (
        settings.mutedSlackChannels.map((c) => (
          <div className="pulse-set-row" key={c.id}>
            <span>#{c.name}</span>
            <button
              type="button"
              className="pulse-ilnk"
              onClick={() => update({ mutedSlackChannels: settings.mutedSlackChannels.filter((m) => m.id !== c.id) })}
            >
              unmute
            </button>
          </div>
        ))
      )}

      <AiSettings />

      <div className="pulse-settings__group">trending</div>
      <div className="pulse-set-row">
        <span>remind me at 10:00 and 11:00 to check trending</span>
        <Toggle on={settings.trendingReminder} onChange={(v) => update({ trendingReminder: v })} />
      </div>

      <div className="pulse-settings__group">try the widget</div>
      <div className="pulse-set-row pulse-set-row--demo">
        {(['meeting', 'task', 'slack', 'clickup', 'trending'] as const).map((kind) => (
          <button key={kind} type="button" className="pulse-ilnk" onClick={() => void window.pulse.widget.demo(kind)}>
            {kind}
          </button>
        ))}
      </div>

      <div className="pulse-settings__group">meetings</div>
      <div className="pulse-set-row">
        <span>google calendar</span>
        <button type="button" className="pulse-ilnk" onClick={onCalendar}>
          {calendar?.connected ? `connected${calendar.name !== '' ? ` · ${calendar.name}` : ''}` : 'not connected — connect'}
        </button>
      </div>
      <div className="pulse-set-row">
        <span>ring before a calendar meeting</span>
        <Toggle on={settings.meetingAlarm} onChange={(v) => update({ meetingAlarm: v })} />
      </div>
      <label className="pulse-set-row">
        <span>first ring</span>
        <select value={settings.meetingLeadMin} onChange={(e) => update({ meetingLeadMin: Number(e.target.value) })}>
          <option value={0}>at the start</option>
          <option value={1}>1 min before</option>
          <option value={2}>2 min before</option>
          <option value={5}>5 min before</option>
          <option value={10}>10 min before</option>
        </select>
      </label>

      <div className="pulse-settings__group">app</div>
      <div className="pulse-set-row">
        <span>launch at login{info && !info.packaged ? ' (installed app only)' : ''}</span>
        <Toggle on={settings.launchAtLogin} onChange={(v) => update({ launchAtLogin: v })} />
      </div>
      <div className="pulse-set-row">
        <span>open nudge from anywhere</span>
        <span className="pulse-set-value">{info?.hotkey ?? (isMac ? '⌥⌘P' : 'Ctrl+Alt+P')}</span>
      </div>

      <button type="button" className="pulse-set-connect" onClick={onManage}>
        connect / update slack &amp; clickup
      </button>
      <button type="button" className="pulse-set-connect" onClick={onCalendar}>
        {calendar?.connected ? 'change google calendar' : 'connect google calendar'}
      </button>
      <button type="button" className="pulse-link" onClick={onClose}>
        done
      </button>
    </div>
  );
}
