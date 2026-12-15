/**
 * Setup. In 'full' mode (first run) it collects the Slack user token, the
 * ClickUp `pk_` token, and — optionally — the four inbox session fields. In
 * 'inbox' mode (re-auth after the inbox session expired) it collects ONLY the
 * four inbox fields and keeps the existing primary tokens, so a routine expiry
 * doesn't force re-pasting the Slack/ClickUp tokens. Values go straight to the
 * main process (Keychain); nothing is kept here.
 */
import { useState } from 'react';

export function Setup({
  onSaved,
  onCancel,
  mode = 'full',
}: {
  onSaved: () => void;
  onCancel?: () => void;
  mode?: 'full' | 'inbox';
}) {
  const [slackToken, setSlackToken] = useState('');
  const [clickupToken, setClickupToken] = useState('');
  const [inboxOpen, setInboxOpen] = useState(mode === 'inbox');
  const [workspaceId, setWorkspaceId] = useState('');
  const [authorization, setAuthorization] = useState('');
  const [csrf, setCsrf] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [missing, setMissing] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    const inbox = { workspaceId, authorization, csrf, sessionId };
    const result =
      mode === 'inbox'
        ? await window.pulse.creds.setInbox(inbox)
        : await window.pulse.creds.set({
            slackToken,
            clickupToken,
            clickupInbox: inboxOpen ? inbox : null,
          });
    setSaving(false);
    if (result.ok) onSaved();
    else setMissing(result.missing);
  }

  const label = (key: string) => (missing.includes(key) ? 'pulse-field pulse-field--error' : 'pulse-field');

  const inboxFields = (
    <div className="pulse-setup__inbox">
      <p className="pulse-setup__hint">
        From a logged-in ClickUp tab: the request headers on any <code>notifications</code> call —
        workspace id, Authorization, CSRF, and session id. These expire; re-enter them when mentions
        stop updating.
      </p>
      <label className={label('workspaceId')}>
        <span>Workspace ID</span>
        <input value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)} />
      </label>
      <label className={label('authorization')}>
        <span>Authorization</span>
        <input type="password" placeholder="Bearer …" value={authorization} onChange={(e) => setAuthorization(e.target.value)} />
      </label>
      <label className={label('csrf')}>
        <span>CSRF</span>
        <input type="password" value={csrf} onChange={(e) => setCsrf(e.target.value)} />
      </label>
      <label className={label('sessionId')}>
        <span>Session ID</span>
        <input type="password" value={sessionId} onChange={(e) => setSessionId(e.target.value)} />
      </label>
    </div>
  );

  return (
    <div className="pulse-setup">
      <h2 className="pulse-setup__title">{mode === 'inbox' ? 'Reconnect ClickUp mentions' : 'Connect Pulse'}</h2>
      <p className="pulse-setup__hint">
        Connect Slack, ClickUp, or both — one is enough. Stored encrypted in your Mac Keychain; nothing
        leaves this machine.
      </p>

      {mode === 'full' && (
        <>
          <label className={label('slackToken')}>
            <span>Slack user token</span>
            <input type="password" placeholder="xoxp-…" value={slackToken} onChange={(e) => setSlackToken(e.target.value)} />
          </label>
          <label className={label('clickupToken')}>
            <span>ClickUp API token</span>
            <input type="password" placeholder="pk_…" value={clickupToken} onChange={(e) => setClickupToken(e.target.value)} />
          </label>
          <button type="button" className="pulse-setup__toggle" onClick={() => setInboxOpen((v) => !v)}>
            {inboxOpen ? '▾' : '▸'} Enable ClickUp mentions (optional)
          </button>
          {inboxOpen && inboxFields}
        </>
      )}

      {mode === 'inbox' && inboxFields}

      {missing.length > 0 && <p className="pulse-setup__error">Please fill in: {missing.join(', ')}</p>}

      <button type="button" className="pulse-setup__save" disabled={saving} onClick={() => void save()}>
        {saving ? 'Saving…' : mode === 'inbox' ? 'Reconnect' : 'Save & start'}
      </button>
      {onCancel && (
        <button type="button" className="pulse-link pulse-setup__cancel" onClick={onCancel}>
          Cancel
        </button>
      )}
    </div>
  );
}
