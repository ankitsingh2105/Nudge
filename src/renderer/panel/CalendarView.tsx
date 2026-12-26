/**
 * Calendar: today and the next week from the user's own calendar, with a join
 * button on every meeting that has a call link. A meeting about to start rings
 * (see main/calendar.ts) and shows here as an alert card until it is joined or
 * dismissed.
 *
 * Until a calendar is connected this shows the ways in: Google sign-in, this
 * Mac's own calendar accounts, or the calendar's private iCal address.
 */
import { useEffect, useState } from 'react';
import type { CalendarState, CalEvent } from '../../shared/types';
import { localDayKey, startOfLocalDay } from '../../shared/calendar-core';
import { useIsMac } from './platform';

const GOOGLE_SETTINGS_URL = 'https://calendar.google.com/calendar/u/0/r/settings';
const DAY = 86_400_000;
const WEEKDAY = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTH = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function clock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function dayTitle(dayStart: number, now: number): string {
  const d = new Date(dayStart);
  const date = `${WEEKDAY[d.getDay()]} ${d.getDate()} ${MONTH[d.getMonth()]}`;
  const diff = Math.round((dayStart - startOfLocalDay(now)) / DAY);
  return diff === 0 ? `today · ${date}` : diff === 1 ? `tomorrow · ${date}` : date;
}

/** "in 12 min", "in 2h 5m", "now", or "" once it is over or on another day. */
function whenLabel(ev: CalEvent, now: number): string {
  if (ev.allDay) return '';
  if (now >= ev.endMs && now > ev.startMs) return 'ended';
  if (now >= ev.startMs) return 'now';
  const mins = Math.ceil((ev.startMs - now) / 60_000);
  if (ev.startMs - startOfLocalDay(now) >= DAY) return '';
  if (mins < 60) return `in ${mins} min`;
  return `in ${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function ringLabel(ev: CalEvent, now: number): string {
  const mins = Math.round((ev.startMs - now) / 60_000);
  const when = mins > 0 ? `starts in ${mins} min` : mins === 0 ? 'starting now' : `started ${-mins} min ago`;
  return `${when} · ${clock(ev.startMs)}`;
}

const CLOUD = {
  project: 'https://console.cloud.google.com/projectcreate',
  api: 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com',
  consent: 'https://console.cloud.google.com/auth/overview',
  client: 'https://console.cloud.google.com/auth/clients/create',
};
const openUrl = (url: string) => () => void window.pulse.app.openExternal(url);

/** Route A: sign in with Google in the browser. Works where a company has switched the other two off. */
function GoogleRoute({ onState }: { onState: (s: CalendarState) => void }) {
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = clientId.trim() !== '' && secret.trim() !== '';

  async function signIn() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const result = await window.pulse.calendar.signInGoogle(clientId, secret);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setClientId('');
    setSecret('');
    onState(result.state);
  }

  async function fromFile() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await window.pulse.calendar.signInGoogleFromFile();
    setBusy(false);
    if (result.ok) onState(result.state);
    else if (result.error !== null) setError(result.error);
  }

  return (
    <div className="pulse-setup__step">
      <div className="pulse-setup__step-title">a · sign in with google</div>
      <button type="button" className="pulse-setup__save pulse-setup__save--inline" disabled={busy} onClick={() => void fromFile()}>
        {busy ? 'waiting for the browser…' : 'already set up? choose the downloaded client file'}
      </button>
      {error !== null && clientId === '' && <p className="pulse-setup__error">{error}</p>}
      <p className="pulse-setup__hint">
        Google has no ready-made sign-in for a personal app, so you make one once — about five minutes, all in your
        browser with your <strong>work account</strong>. Each button opens the right page.
      </p>
      <ol className="pulse-steps">
        <li>
          <button type="button" className="pulse-ilnk" onClick={openUrl(CLOUD.project)}>
            create a project ↗
          </button>{' '}
          — name it <strong>Nudge</strong>, press <strong>Create</strong>, and keep it selected in the top bar.
        </li>
        <li>
          <button type="button" className="pulse-ilnk" onClick={openUrl(CLOUD.api)}>
            google calendar api ↗
          </button>{' '}
          — press <strong>Enable</strong>.
        </li>
        <li>
          <button type="button" className="pulse-ilnk" onClick={openUrl(CLOUD.consent)}>
            google auth platform ↗
          </button>{' '}
          — <strong>Get started</strong>: app name <strong>Nudge</strong>, your email, audience{' '}
          <strong>Internal</strong>, finish.
        </li>
        <li>
          <button type="button" className="pulse-ilnk" onClick={openUrl(CLOUD.client)}>
            create a client ↗
          </button>{' '}
          — application type <strong>Desktop app</strong>, press <strong>Create</strong>. Copy the{' '}
          <strong>Client ID</strong> and <strong>Client secret</strong> it shows into the boxes below — or press{' '}
          <strong>Download JSON</strong> and use the button above.
        </li>
        <li>
          Press <strong>sign in with google</strong>. Your browser opens; pick your work account and press{' '}
          <strong>Allow</strong>.
        </li>
      </ol>
      <label className={error !== null ? 'pulse-field pulse-field--error' : 'pulse-field'}>
        <span>Client ID</span>
        <input placeholder="….apps.googleusercontent.com" value={clientId} onChange={(e) => setClientId(e.target.value)} />
      </label>
      <label className={error !== null ? 'pulse-field pulse-field--error' : 'pulse-field'}>
        <span>Client secret</span>
        <input
          type="password"
          placeholder="GOCSPX-…"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void signIn();
          }}
        />
      </label>
      {error !== null && clientId !== '' && <p className="pulse-setup__error">{error}</p>}
      <button type="button" className="pulse-setup__save pulse-setup__save--inline" disabled={!ready} onClick={() => void signIn()}>
        {busy ? 'waiting for the browser… (press to start again)' : 'sign in with google'}
      </button>
      <p className="pulse-setup__hint">
        Pulse asks only to <strong>read</strong> your events. No "Internal" choice in step 3? Then the project is not
        inside your company — pick your company as the organisation in step 1.
      </p>
    </div>
  );
}

/** Route B: this Mac's own calendar accounts. */
function MacRoute({ onState }: { onState: (s: CalendarState) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connect() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await window.pulse.calendar.useMac();
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onState(result.state);
  }

  return (
    <div className="pulse-setup__step">
      <div className="pulse-setup__step-title">b · through this mac</div>
      <ol className="pulse-steps">
        <li>
          Press <strong>open internet accounts</strong>. Choose <strong>Add Account → Google</strong>, sign in with your
          work account, and leave <strong>Calendars</strong> switched on. Skip this if the account is already listed.
        </li>
        <li>
          Press <strong>use this mac's calendar</strong>. macOS asks whether Nudge may see your calendar — choose{' '}
          <strong>Allow Full Access</strong>.
        </li>
      </ol>
      <button type="button" className="pulse-setup__open" onClick={() => void window.pulse.calendar.openMacSettings('accounts')}>
        1 · open internet accounts ↗
      </button>
      <button type="button" className="pulse-setup__save pulse-setup__save--inline" disabled={busy} onClick={() => void connect()}>
        {busy ? 'waiting for macOS…' : '2 · use this mac’s calendar'}
      </button>
      {error !== null && (
        <>
          <p className="pulse-setup__error">{error}</p>
          {/allowed|Full Access/.test(error) && (
            <button type="button" className="pulse-setup__open" onClick={() => void window.pulse.calendar.openMacSettings('privacy')}>
              open calendar permissions ↗
            </button>
          )}
        </>
      )}
      <p className="pulse-setup__hint">
        Just added the account? Open the Mac's Calendar app once so it downloads your events, then press 2.
      </p>
    </div>
  );
}

function Connect({ onState, onCancel }: { onState: (s: CalendarState) => void; onCancel?: () => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [others, setOthers] = useState(false);
  // The "through this mac" route reads the Mac's own calendar, so it is shown on macOS only.
  const isMac = useIsMac();

  async function save() {
    if (url.trim() === '' || busy) return;
    setBusy(true);
    setError(null);
    const result = await window.pulse.calendar.setUrl(url);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setUrl('');
    onState(result.state);
  }

  return (
    <div className="pulse-setup">
      <h2 className="pulse-setup__title">Connect your calendar</h2>
      <GoogleRoute onState={onState} />

      <button type="button" className="pulse-setup__toggle" onClick={() => setOthers((v) => !v)}>
        {others ? '▾' : '▸'} {isMac ? 'two other ways' : 'one other way'} (many companies switch these off)
      </button>
      {others && isMac && <MacRoute onState={onState} />}
      {others && (
      <div className="pulse-setup__step">
        <div className="pulse-setup__step-title">{isMac ? 'c' : 'b'} · with google's secret address</div>
        <p className="pulse-setup__hint">
          In Google Calendar: <strong>Settings</strong> → your name under <strong>Settings for my calendars</strong> →{' '}
          <strong>Integrate calendar</strong> → copy <strong>Secret address in iCal format</strong> (not the Public
          address above it). Many companies switch this box off.
        </p>
        <button type="button" className="pulse-setup__open" onClick={() => void window.pulse.app.openExternal(GOOGLE_SETTINGS_URL)}>
          open google calendar settings ↗
        </button>
        <label className={error !== null ? 'pulse-field pulse-field--error' : 'pulse-field'}>
          <span>Secret address in iCal format</span>
          <input
            type="password"
            placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void save();
            }}
          />
        </label>
        {error !== null && <p className="pulse-setup__error">{error}</p>}
        <button type="button" className="pulse-setup__save pulse-setup__save--inline" disabled={busy || url.trim() === ''} onClick={() => void save()}>
          {busy ? 'reading the calendar…' : 'connect with the address'}
        </button>
      </div>
      )}
      {onCancel && (
        <button type="button" className="pulse-link pulse-setup__cancel" onClick={onCancel}>
          cancel
        </button>
      )}
      <p className="pulse-setup__hint pulse-setup__foot">
        Pulse only reads the calendar and keeps it on this {isMac ? 'Mac' : 'PC'}. The sign-in (or a secret address) is stored encrypted{' '}
        {isMac ? 'in your Keychain' : 'with your Windows account'}.
      </p>
    </div>
  );
}

export function CalendarView({ state, onState }: { state: CalendarState | null; onState: (s: CalendarState) => void }) {
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);

  useEffect(() => {
    // Opening the tab re-reads the calendar (at most once a minute).
    void window.pulse.calendar.refresh(false).then(onState);
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, [onState]);

  if (state === null) return <div className="pulse-cal" />;
  if (!state.connected) return <Connect onState={onState} />;
  if (changing) {
    return (
      <Connect
        onCancel={() => setChanging(false)}
        onState={(s) => {
          setChanging(false);
          onState(s);
        }}
      />
    );
  }

  const refresh = () => {
    if (busy) return;
    setBusy(true);
    void window.pulse.calendar
      .refresh(true)
      .then(onState)
      .finally(() => setBusy(false));
  };
  const join = (ev: CalEvent) => void window.pulse.calendar.join(ev.id).then(onState);
  const dismiss = (ev: CalEvent) => void window.pulse.calendar.dismiss(ev.id).then(onState);

  const today = startOfLocalDay(now);
  const ringing = state.events.filter((ev) => state.ringing.includes(ev.id));

  // Group by the day an event starts on; one that began earlier sits under today.
  const days = new Map<number, CalEvent[]>();
  days.set(today, []);
  for (const ev of state.events) {
    if (Math.max(ev.endMs, ev.startMs + 1) <= today) continue;
    const key = Math.max(startOfLocalDay(ev.startMs), today);
    days.set(key, [...(days.get(key) ?? []), ev]);
  }
  const dayKeys = [...days.keys()].sort((a, b) => a - b);

  return (
    <div className="pulse-cal">
      <h3 className="pulse-section__title">calendar · next 7 days</h3>

      {state.error !== null ? (
        <div className="pulse-status pulse-status--error">
          <span>{state.error}</span>
          <button type="button" className="pulse-status__fix" onClick={refresh} disabled={busy}>
            {busy ? '…' : 'retry'}
          </button>
          {state.source === 'mac' && /Privacy/.test(state.error) && (
            <button type="button" className="pulse-status__fix" onClick={() => void window.pulse.calendar.openMacSettings('privacy')}>
              open settings
            </button>
          )}
        </div>
      ) : (
        <div className="pulse-trend__meta">
          <span>
            {state.name !== '' ? `${state.name} · ` : ''}
            {state.fetchedAt !== null ? `as of ${clock(state.fetchedAt)}` : 'not read yet'}
          </span>
          <button type="button" className="pulse-ilnk" onClick={refresh} disabled={busy}>
            {busy ? 'reading…' : 'refresh'}
          </button>
        </div>
      )}

      {ringing.map((ev) => (
        <article key={`ring-${ev.id}`} className="pulse-task pulse-task--alert">
          <div className="pulse-task__head">
            <span className="pulse-task__title">{ev.title}</span>
          </div>
          <div className="pulse-alert__t">{ringLabel(ev, now)}</div>
          <div className="pulse-task__row">
            <button type="button" className="pulse-task__ack" onClick={() => join(ev)}>
              {ev.joinUrl !== null ? 'join now' : ev.openUrl !== null ? 'open in calendar' : 'ok'}
            </button>
            <span className="pulse-task__meta" />
            <button type="button" className="pulse-task__ext" onClick={() => dismiss(ev)}>
              dismiss
            </button>
          </div>
        </article>
      ))}

      {dayKeys.map((day) => {
        const events = days.get(day) ?? [];
        return (
          <section key={localDayKey(day)} className="pulse-cal__day">
            <div className="pulse-cal__date">{dayTitle(day, now)}</div>
            {events.length === 0 && <p className="pulse-cal__none">— nothing today —</p>}
            {events.map((ev) => {
              const over = !ev.allDay && now >= ev.endMs && now > ev.startMs;
              const live = !ev.allDay && now >= ev.startMs && !over;
              const when = whenLabel(ev, now);
              return (
                <article key={ev.id} className={`pulse-ev ${over ? 'is-over' : ''} ${live ? 'is-live' : ''}`}>
                  <span className="pulse-ev__time">{ev.allDay ? 'all day' : `${clock(ev.startMs)}–${clock(ev.endMs)}`}</span>
                  <span className="pulse-ev__body">
                    <span className="pulse-ev__title" title={ev.title}>
                      {ev.title}
                    </span>
                    {(when !== '' || (ev.location !== '' && ev.joinUrl === null)) && (
                      <span className="pulse-ev__meta">
                        {when}
                        {when !== '' && ev.location !== '' && ev.joinUrl === null ? ' · ' : ''}
                        {ev.joinUrl === null ? ev.location : ''}
                      </span>
                    )}
                  </span>
                  {ev.joinUrl !== null ? (
                    <button type="button" className="pulse-ev__join" title="Open the call" onClick={() => join(ev)}>
                      join
                    </button>
                  ) : ev.openUrl !== null ? (
                    <button type="button" className="pulse-ev__open" title="Open in Google Calendar" onClick={() => join(ev)}>
                      open
                    </button>
                  ) : null}
                </article>
              );
            })}
          </section>
        );
      })}

      <div className="pulse-cal__foot">
        <button type="button" className="pulse-ilnk" onClick={() => setChanging(true)}>
          change calendar
        </button>
        <button type="button" className="pulse-ilnk" onClick={() => void window.pulse.calendar.disconnect().then(onState)}>
          disconnect
        </button>
      </div>
    </div>
  );
}
