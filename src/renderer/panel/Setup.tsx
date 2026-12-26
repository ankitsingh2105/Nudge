/**
 * Setup. In 'full' mode it collects the Slack user token and the ClickUp `pk_`
 * token — one credential per service, both long-lived. In 'inbox' mode (re-auth
 * of the optional private-inbox session) it collects only those session fields.
 * Values go straight to the main process (Keychain); nothing is kept here.
 *
 * Saving is followed by a real check of every source, and the result is shown
 * here before the screen closes. A token that saves but does not work — wrong
 * workspace, missing scope, revoked — used to look identical to one that does.
 */
import { useEffect, useState } from 'react';
import type { AppStatus, SourceStatus } from '../../shared/types';
import { useIsMac } from './platform';

/** The Slack app Pulse needs: user-token scopes only, nothing posted as a bot. */
const SLACK_MANIFEST = {
  display_information: { name: 'Nudge (personal)' },
  oauth_config: {
    scopes: {
      user: ['search:read', 'im:history', 'im:read', 'users:read', 'chat:write'],
    },
  },
  settings: { org_deploy_enabled: false, socket_mode_enabled: false, token_rotation_enabled: false },
};
const SLACK_CREATE_URL = `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(SLACK_MANIFEST))}`;
const CLICKUP_TOKEN_URL = 'https://app.clickup.com/settings/apps';

const MARK: Record<SourceStatus['state'], string> = { ok: '✓', off: '○', pending: '…', error: '✗', reauth: '✗' };

function Verdict({ name, status }: { name: string; status: SourceStatus }) {
  return (
    <div className={`pulse-verify__row pulse-verify__row--${status.state}`}>
      <span className="pulse-verify__mark">{MARK[status.state]}</span>
      <span className="pulse-verify__name">{name}</span>
      <span className="pulse-verify__detail">
        {status.detail}
        {status.state === 'ok' ? ` · ${status.count} item${status.count === 1 ? '' : 's'}` : ''}
      </span>
    </div>
  );
}

export function Setup({
  onSaved,
  onCancel,
  onCalendar,
  mode = 'full',
}: {
  onSaved: () => void;
  onCancel?: () => void;
  /** Go to the calendar tab — the calendar is connected there, not on this screen. */
  onCalendar?: () => void;
  mode?: 'full' | 'inbox';
}) {
  const isMac = useIsMac();
  const [slackToken, setSlackToken] = useState('');
  const [clickupToken, setClickupToken] = useState('');
  const [inboxOpen, setInboxOpen] = useState(mode === 'inbox');
  const [host, setHost] = useState('');
  const [workspaceId, setWorkspaceId] = useState('');
  const [authorization, setAuthorization] = useState('');
  const [csrf, setCsrf] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [missing, setMissing] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<AppStatus | null>(null);
  /** Set once a save has been verified, so the result stays on screen. */
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    void window.pulse.status.get().then(setStatus);
  }, []);

  async function save() {
    setSaving(true);
    setMissing([]);
    const inbox = { host, workspaceId, authorization, csrf, sessionId };
    const result =
      mode === 'inbox'
        ? await window.pulse.creds.setInbox(inbox)
        : await window.pulse.creds.set({
            slackToken,
            clickupToken,
            clickupInbox: inboxOpen ? inbox : null,
          });
    if (!result.ok) {
      setSaving(false);
      setMissing(result.missing);
      return;
    }
    // Prove it: check every source for real, then show what came back.
    setStatus(await window.pulse.status.check());
    setSlackToken('');
    setClickupToken('');
    setSaving(false);
    setVerified(true);
  }

  const label = (key: string) => (missing.includes(key) ? 'pulse-field pulse-field--error' : 'pulse-field');
  const open = (url: string) => void window.pulse.app.openExternal(url);
  const slackOn = status !== null && status.slack.state !== 'off';
  const clickupOn = status !== null && status.clickupAssigned.state !== 'off';

  const inboxFields = (
    <div className="pulse-setup__inbox">
      <p className="pulse-setup__hint">
        Not needed for mentions any more — those come from the API token above. This adds ClickUp's
        private web-inbox as an extra source. From DevTools → Network on the ClickUp Inbox, copy the{' '}
        <code>notifications/bundles/search</code> request's host and headers. The Authorization value
        expires within hours.
      </p>
      <label className={label('host')}>
        <span>Host</span>
        <input placeholder="frontdoor-prod-…clickup.com" value={host} onChange={(e) => setHost(e.target.value)} />
      </label>
      <label className={label('workspaceId')}>
        <span>Workspace ID</span>
        <input value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)} />
      </label>
      <label className={label('authorization')}>
        <span>Authorization</span>
        <input type="password" placeholder="Bearer …" value={authorization} onChange={(e) => setAuthorization(e.target.value)} />
      </label>
      <label className={label('csrf')}>
        <span>X-CSRF</span>
        <input type="password" value={csrf} onChange={(e) => setCsrf(e.target.value)} />
      </label>
      <label className={label('sessionId')}>
        <span>sessionId</span>
        <input type="password" value={sessionId} onChange={(e) => setSessionId(e.target.value)} />
      </label>
    </div>
  );

  return (
    <div className="pulse-setup">
      <h2 className="pulse-setup__title">{mode === 'inbox' ? 'Reconnect ClickUp inbox' : 'Connect Nudge'}</h2>

      {status && (
        <div className="pulse-verify">
          <Verdict name="slack" status={status.slack} />
          <Verdict name="clickup tasks" status={status.clickupAssigned} />
          <Verdict name="clickup mentions" status={status.clickupMentions} />
        </div>
      )}

      {verified && (
        <button type="button" className="pulse-setup__save" onClick={onSaved}>
          done
        </button>
      )}

      {mode === 'full' && (
        <>
          <div className="pulse-setup__step">
            <div className="pulse-setup__step-title">slack</div>
            <p className="pulse-setup__hint">
              Slack needs a personal <strong>user token</strong>. 1) create the app (your workspace → Create).
              2) <strong>Install to Workspace</strong> → Allow. 3) under <strong>OAuth &amp; Permissions</strong>,
              copy the <strong>User OAuth Token</strong> (<code>xoxp-…</code>).
            </p>
            <button type="button" className="pulse-setup__open" onClick={() => open(SLACK_CREATE_URL)}>
              create the slack app ↗
            </button>
            <label className={label('slackToken')}>
              <span>Slack user token{slackOn ? ' — leave blank to keep the saved one' : ''}</span>
              <input type="password" placeholder="xoxp-…" value={slackToken} onChange={(e) => setSlackToken(e.target.value)} />
            </label>
          </div>

          <div className="pulse-setup__step">
            <div className="pulse-setup__step-title">clickup</div>
            <p className="pulse-setup__hint">
              One API token covers assigned tasks <em>and</em> @mentions. Switch to the workspace you actually
              work in first — a token only sees the workspaces of the account that created it. Then{' '}
              <strong>Settings → Apps → API Token</strong> → copy (<code>pk_…</code>).
            </p>
            <button type="button" className="pulse-setup__open" onClick={() => open(CLICKUP_TOKEN_URL)}>
              open clickup api settings ↗
            </button>
            <label className={label('clickupToken')}>
              <span>ClickUp API token{clickupOn ? ' — leave blank to keep the saved one' : ''}</span>
              <input type="password" placeholder="pk_…" value={clickupToken} onChange={(e) => setClickupToken(e.target.value)} />
            </label>
          </div>

          {onCalendar && (
            <div className="pulse-setup__step">
              <div className="pulse-setup__step-title">google calendar</div>
              <p className="pulse-setup__hint">
                Meetings and their alarms are set up on the <strong>cal</strong> tab: you paste one address copied from
                Google Calendar's settings. No token and no Google sign-in.
              </p>
              <button type="button" className="pulse-setup__open" onClick={onCalendar}>
                set up the calendar →
              </button>
            </div>
          )}

          <button type="button" className="pulse-setup__toggle" onClick={() => setInboxOpen((v) => !v)}>
            {inboxOpen ? '▾' : '▸'} advanced: clickup private inbox (optional)
          </button>
          {inboxOpen && inboxFields}
        </>
      )}

      {mode === 'inbox' && inboxFields}

      {missing.length > 0 && <p className="pulse-setup__error">Please fill in: {missing.join(', ')}</p>}

      <button type="button" className="pulse-setup__save" disabled={saving} onClick={() => void save()}>
        {saving ? 'saving & checking…' : mode === 'inbox' ? 'reconnect' : 'save & verify'}
      </button>
      {onCancel && (
        <button type="button" className="pulse-link pulse-setup__cancel" onClick={onCancel}>
          {verified ? 'close' : 'cancel'}
        </button>
      )}
      <p className="pulse-setup__hint pulse-setup__foot">Tokens are stored encrypted {isMac ? 'in your Mac Keychain' : 'with your Windows account (DPAPI)'}; nothing leaves this machine.</p>
    </div>
  );
}
