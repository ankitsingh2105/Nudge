/** Settings: poll interval, sound, ring-on-new, OS notifications. */
import { useEffect, useState } from 'react';
import type { AppSettings } from '../../shared/types';
import { POLL_SECONDS_FLOOR } from '../../shared/config';

export function Settings({ onClose, onManage }: { onClose: () => void; onManage: () => void }) {
  const [settings, setSettings] = useState<AppSettings | null>(null);

  useEffect(() => {
    void window.pulse.settings.get().then(setSettings);
  }, []);

  if (settings === null) return <div className="pulse-settings" />;

  function update(patch: Partial<AppSettings>) {
    const next = { ...(settings as AppSettings), ...patch };
    setSettings(next);
    void window.pulse.settings.set(patch);
  }

  return (
    <div className="pulse-settings">
      <label className="pulse-set-row">
        <span>Check every</span>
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

      <label className="pulse-set-row pulse-set-row--toggle">
        <span>Wave on a new item</span>
        <input type="checkbox" checked={settings.ringOnAlert} onChange={(e) => update({ ringOnAlert: e.target.checked })} />
      </label>
      <label className="pulse-set-row pulse-set-row--toggle">
        <span>Play a sound</span>
        <input type="checkbox" checked={settings.sound} onChange={(e) => update({ sound: e.target.checked })} />
      </label>
      <label className="pulse-set-row pulse-set-row--toggle">
        <span>Show macOS notifications</span>
        <input
          type="checkbox"
          checked={settings.osNotification}
          onChange={(e) => update({ osNotification: e.target.checked })}
        />
      </label>

      <button type="button" className="pulse-set-connect" onClick={onManage}>
        Connect / update accounts
      </button>
      <button type="button" className="pulse-link" onClick={onClose}>
        Done
      </button>
    </div>
  );
}
