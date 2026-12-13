/**
 * First-run setup. Collects the Slack user token, the ClickUp `pk_` token, and
 * — optionally — the four ClickUp inbox session fields that unlock mentions.
 * Values go straight to the main process (Keychain); nothing is kept here.
 */
import { useState } from 'react';

export function Setup({ onSaved, initialInboxOpen = false }: { onSaved: () => void; initialInboxOpen?: boolean }) {
  const [slackToken, setSlackToken] = useState('');
  const [clickupToken, setClickupToken] = useState('');
  const [inboxOpen, setInboxOpen] = useState(initialInboxOpen);
  const [workspaceId, setWorkspaceId] = useState('');
  const [authorization, setAuthorization] = useState('');
  const [csrf, setCsrf] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [missing, setMissing] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    const result = await window.pulse.creds.set({
      slackToken,
      clickupToken,
      clickupInbox: inboxOpen ? { workspaceId, authorization, csrf, sessionId } : null,
    });
    setSaving(false);
    if (result.ok) {
      onSaved();
    } else {
      setMissing(result.missing);
    }
  }

  const label = (key: string) => (missing.includes(key) ? 'pulse-field pulse-field--error' : 'pulse-field');

  return (
    <div className="pulse-setup">
      <h2 className="pulse-setup__title">Connect Pulse</h2>
      <p className="pulse-setup__hint">Stored encrypted in your Mac Keychain. Nothing leaves this machine.</p>

      <label className={label('slackToken')}>
        <span>Slack user token</span>
        <input
          type="password"
          placeholder="xoxp-…"
          value={slackToken}
          onChange={(e) => setSlackToken(e.target.value)}
        />
      </label>

      <label className={label('clickupToken')}>
        <span>ClickUp API token</span>
        <input
          type="password"
          placeholder="pk_…"
          value={clickupToken}
          onChange={(e) => setClickupToken(e.target.value)}
        />
      </label>

      <button type="button" className="pulse-setup__toggle" onClick={() => setInboxOpen((v) => !v)}>
        {inboxOpen ? '▾' : '▸'} Enable ClickUp mentions (optional)
      </button>

      {inboxOpen && (
        <div className="pulse-setup__inbox">
          <p className="pulse-setup__hint">
            From a logged-in ClickUp tab: the request headers on any{' '}
            <code>notifications</code> call — workspace id, Authorization, CSRF, and session id. These
            expire; re-enter them when mentions stop updating.
          </p>
          <label className="pulse-field">
            <span>Workspace ID</span>
            <input value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)} />
          </label>
          <label className="pulse-field">
            <span>Authorization</span>
            <input
              type="password"
              placeholder="Bearer …"
              value={authorization}
              onChange={(e) => setAuthorization(e.target.value)}
            />
          </label>
          <label className="pulse-field">
            <span>CSRF</span>
            <input type="password" value={csrf} onChange={(e) => setCsrf(e.target.value)} />
          </label>
          <label className="pulse-field">
            <span>Session ID</span>
            <input type="password" value={sessionId} onChange={(e) => setSessionId(e.target.value)} />
          </label>
        </div>
      )}

      {missing.length > 0 && (
        <p className="pulse-setup__error">Please fill in: {missing.join(', ')}</p>
      )}

      <button type="button" className="pulse-setup__save" disabled={saving} onClick={() => void save()}>
        {saving ? 'Saving…' : 'Save & start'}
      </button>
    </div>
  );
}
