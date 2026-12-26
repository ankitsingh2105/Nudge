/**
 * The stopwatch strip at the top of the Tasks tab. The state lives in the main
 * process (so it keeps running with the panel shut, and across a quit); this
 * only draws it. While it runs, the time on screen is worked out here from the
 * moment it started, once a frame. Frames stop when the panel is hidden, and
 * nothing is asked of the main process per frame.
 *
 * Keys, when focus is not in a field: Space starts and pauses, L marks a lap.
 * Space is left to a focused button outside the strip (it presses that button),
 * so after clicking a tab or a preset, click elsewhere or use the button.
 */
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { elapsed, formatElapsed, IDLE, lapRows, MAX_LAPS, type StopwatchState } from '../../shared/stopwatch-core';

/** A click must not leave focus on a stopwatch button, or Space would press it again. */
const keepFocus = (e: MouseEvent) => e.preventDefault();

export function Stopwatch() {
  const [state, setState] = useState<StopwatchState>(IDLE);
  const [now, setNow] = useState(Date.now());
  const latest = useRef(state);
  latest.current = state;

  useEffect(() => {
    void window.pulse.stopwatch.get().then(setState);
    return window.pulse.stopwatch.onChange(setState);
  }, []);

  // Tick only while running. requestAnimationFrame does not fire in a hidden window.
  useEffect(() => {
    setNow(Date.now());
    if (!state.running) return;
    let frame = requestAnimationFrame(function tick() {
      setNow(Date.now());
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [state]);

  const toggle = () =>
    void (latest.current.running ? window.pulse.stopwatch.pause() : window.pulse.stopwatch.start()).then(setState);
  const lap = () => void window.pulse.stopwatch.lap().then(setState);
  const reset = () => void window.pulse.stopwatch.reset().then(setState);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      const tag = el?.tagName ?? '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable === true) return;
      if (e.key === ' ') {
        if (tag === 'BUTTON') {
          // Space on a focused button presses that button. Leave that alone for
          // start/pause itself and for buttons outside the stopwatch; on lap or
          // reset, Space still means start/pause.
          if (el?.closest('.pulse-sw') == null || el.hasAttribute('data-sw-toggle')) return;
        }
        e.preventDefault();
        toggle();
      } else if (e.key.toLowerCase() === 'l' && latest.current.running) {
        lap();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const total = elapsed(state, now);
  const rows = lapRows(state);
  const on = state.running || total > 0 || rows.length > 0;

  return (
    <section className={`pulse-sw ${on ? 'pulse-sw--on' : ''} ${state.running ? 'pulse-sw--running' : ''}`} aria-label="Stopwatch">
      <div className="pulse-sw__row">
        {!on && <span className="pulse-sw__label">stopwatch</span>}
        <span className="pulse-sw__time" role="timer">
          {formatElapsed(total)}
        </span>
        {/* reset comes first so lap and start/pause never move under the pointer */}
        {((!state.running && total > 0) || rows.length > 0) && (
          <button type="button" className="pulse-task__ext" onMouseDown={keepFocus} onClick={reset}>
            reset
          </button>
        )}
        {state.running && (
          <button type="button" className="pulse-task__ext" disabled={rows.length >= MAX_LAPS} title="Lap (L)" onMouseDown={keepFocus} onClick={lap}>
            lap
          </button>
        )}
        <button type="button" className={state.running ? 'pulse-task__ack' : 'pulse-task__go'} title="Start / pause (Space)" data-sw-toggle onMouseDown={keepFocus} onClick={toggle}>
          {state.running ? 'pause' : total > 0 ? 'resume' : 'start'}
        </button>
      </div>
      {rows.length > 0 && (
        <ol className="pulse-sw__laps">
          {rows.map((r) => (
            <li key={r.n}>
              <span className="pulse-sw__lap-n">lap {r.n}</span>
              <span className="pulse-sw__lap-split">{formatElapsed(r.splitMs)}</span>
              <span>{formatElapsed(r.totalMs)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
