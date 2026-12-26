/**
 * The Timer tab: a stopwatch, and a countdown ("back timer") under it.
 *
 * Both clocks live in the main process, so they keep going with the panel shut
 * and across a quit; this only draws them. While the countdown runs, the time
 * on screen is worked out here from the moment it ends, a few times a second,
 * and only while this tab is showing. Nothing is asked of the main process per
 * tick. When it reaches zero the main process rings (widget, sound,
 * notification) and this shows "time's up" until it is dismissed.
 */
import { useEffect, useRef, useState } from 'react';
import {
  formatRemaining,
  IDLE,
  MAX_LABEL,
  parseDuration,
  remaining,
  type CountdownState,
} from '../../shared/countdown-core';
import { Stopwatch } from './Stopwatch';

const MIN = 60_000;
const PRESETS: Array<[string, number]> = [
  ['1m', MIN],
  ['5m', 5 * MIN],
  ['10m', 10 * MIN],
  ['15m', 15 * MIN],
  ['25m', 25 * MIN],
  ['30m', 30 * MIN],
  ['1h', 60 * MIN],
];

function Countdown() {
  const [state, setState] = useState<CountdownState>(IDLE);
  const [now, setNow] = useState(Date.now());
  const [custom, setCustom] = useState('');
  const [label, setLabel] = useState('');
  const labelRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void window.pulse.countdown.get().then(setState);
    return window.pulse.countdown.onChange(setState);
  }, []);

  // The saved label fills the field, unless it is being typed in right now.
  useEffect(() => {
    if (document.activeElement !== labelRef.current) setLabel(state.label);
  }, [state.label]);

  // Tick only while running (and, being an effect, only while this tab is mounted).
  useEffect(() => {
    setNow(Date.now());
    if (!state.running) return;
    const id = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(id);
  }, [state]);

  const api = window.pulse.countdown;
  const typed = custom.trim() === '' ? null : parseDuration(custom);
  const unreadable = custom.trim() !== '' && typed === null;

  /** Start or resume, taking in whatever is typed in the two fields first. */
  const go = async () => {
    if (unreadable) return;
    if (typed !== null) {
      // A chosen length always begins from the full length, even when it is the
      // one already set (set() alone would only rename a paused countdown).
      await api.set(typed, label);
      await api.reset();
      setCustom('');
    } else if (label.trim() !== state.label) {
      await api.set(state.durationMs, label);
    }
    setState(await api.start());
  };
  const pick = (ms: number) => {
    setCustom('');
    // set() then reset(): picking the length already set puts a paused countdown back to it.
    void api
      .set(ms, label)
      .then(() => api.reset())
      .then(setState);
  };

  const left = remaining(state, now);
  const fired = state.firedAt !== null;
  // "Differs from", not "less than": time added while paused can take it past the set length.
  const paused = !state.running && !fired && state.remainingMs !== state.durationMs;
  const pct = fired ? 100 : Math.max(0, Math.min(100, (1 - left / state.durationMs) * 100));

  if (fired) {
    return (
      <section className="pulse-cd pulse-cd--fired" aria-label="Timer">
        <div className="pulse-cd__row">
          <span className="pulse-cd__time" role="timer">
            time's up
          </span>
          {state.label !== '' && <span className="pulse-cd__label">{state.label}</span>}
        </div>
        <div className="pulse-cd__bar">
          <i style={{ width: '100%' }} />
        </div>
        <div className="pulse-cd__row">
          <button type="button" className="pulse-task__ack" onClick={() => void api.dismiss().then(setState)}>
            dismiss
          </button>
          <span className="pulse-cd__gap" />
          <button type="button" className="pulse-task__ext" title={`Start ${formatRemaining(state.durationMs)} again`} onClick={() => void api.start().then(setState)}>
            again
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className={`pulse-cd ${state.running ? 'pulse-cd--running' : ''}`} aria-label="Timer">
      <div className="pulse-cd__row">
        <span className="pulse-cd__time" role="timer">
          {formatRemaining(left)}
        </span>
        {state.running && state.label !== '' && <span className="pulse-cd__label">{state.label}</span>}
      </div>
      <div className="pulse-cd__bar">
        <i style={{ width: `${pct}%` }} />
      </div>
      <div className="pulse-cd__row">
        {(state.running || paused) && (
          <>
            <button type="button" className="pulse-task__ext" onClick={() => void api.reset().then(setState)}>
              reset
            </button>
            <button type="button" className="pulse-task__ext" onClick={() => void api.add(MIN).then(setState)}>
              +1m
            </button>
            <button type="button" className="pulse-task__ext" onClick={() => void api.add(5 * MIN).then(setState)}>
              +5m
            </button>
          </>
        )}
        <span className="pulse-cd__gap" />
        {state.running ? (
          <button type="button" className="pulse-task__ack" onClick={() => void api.pause().then(setState)}>
            pause
          </button>
        ) : (
          <button type="button" className="pulse-task__go" disabled={unreadable} onClick={() => void go()}>
            {paused && typed === null ? 'resume' : 'start'}
          </button>
        )}
      </div>
      {!state.running && (
        <>
          <div className="pulse-when pulse-cd__presets">
            {PRESETS.map(([name, ms]) => (
              <button key={name} type="button" className={`pulse-when__preset ${custom.trim() === '' && state.durationMs === ms ? 'is-on' : ''}`} onClick={() => pick(ms)}>
                {name}
              </button>
            ))}
          </div>
          <form
            className="pulse-cd__fields"
            onSubmit={(e) => {
              e.preventDefault();
              void go();
            }}
          >
            <input
              className="pulse-cd__input pulse-cd__input--len"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              placeholder="90 · 1:30 · 45s · 1h30m"
              aria-label="Custom length"
              aria-invalid={unreadable}
              spellCheck={false}
            />
            <input
              ref={labelRef}
              className="pulse-cd__input"
              value={label}
              maxLength={MAX_LABEL}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="label (optional)"
              aria-label="Label"
            />
            {/* Enter in either field starts it. */}
            <button type="submit" hidden />
          </form>
          {custom.trim() !== '' && (
            <div className={`pulse-when__echo ${unreadable ? 'pulse-cd__bad' : ''}`}>
              {typed !== null ? `= ${formatRemaining(typed)} — Enter to start` : 'cannot read that. A number is minutes; or 1:30, 45s, 2h, 1h30m (up to 24h)'}
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function TimerView() {
  return (
    <div className="pulse-timer">
      <div className="pulse-section__title">stopwatch</div>
      <Stopwatch />
      <div className="pulse-section__title">timer</div>
      <Countdown />
    </div>
  );
}
