/**
 * The Tasks view. Add a task (name, optional start time, duration). A timed
 * task AUTO-STARTS at its time and nags until you Acknowledge; the same nag
 * runs when the session ends. Active tasks show a progress bar. A no-time task
 * is a plain to-do you Start by hand.
 */
import { useEffect, useRef, useState } from 'react';
import type { Task } from '../../shared/types';

const DURATIONS = [
  { label: '30m', ms: 30 * 60_000 },
  { label: '1h', ms: 60 * 60_000 },
  { label: '2h', ms: 120 * 60_000 },
];

function startAtFromTime(hhmm: string): number | null {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  let t = d.getTime();
  if (t < Date.now()) t += 24 * 3_600_000;
  return t;
}

const clockLabel = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const durLabel = (ms: number) => DURATIONS.find((d) => d.ms === ms)?.label ?? `${Math.round(ms / 60_000)}m`;

function remainingLabel(endAt: number, now: number): string {
  const sec = Math.round((endAt - now) / 1000);
  if (sec < 60) return `${Math.max(0, sec)}s left`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m left`;
  return `${Math.floor(min / 60)}h ${min % 60}m left`;
}

export function TaskView() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [title, setTitle] = useState('');
  const [time, setTime] = useState('');
  const [dur, setDur] = useState(DURATIONS[1].ms);
  const [now, setNow] = useState(Date.now());
  const extendDur = useRef<Record<string, number>>({});

  useEffect(() => {
    void window.pulse.tasks.list().then(setTasks);
    window.pulse.tasks.onRefresh(() => void window.pulse.tasks.list().then(setTasks));
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  async function add() {
    if (title.trim() === '') return;
    setTasks(await window.pulse.tasks.add(title, startAtFromTime(time), dur));
    setTitle('');
    setTime('');
  }

  const extendFor = (t: Task) => extendDur.current[t.id] ?? t.durationMs;
  const durSelect = (t: Task, prefix: string) => (
    <select
      className="pulse-task__dur"
      defaultValue={t.durationMs}
      onChange={(e) => (extendDur.current[t.id] = Number(e.target.value))}
    >
      {DURATIONS.map((d) => (
        <option key={d.label} value={d.ms}>
          {prefix}
          {d.label}
        </option>
      ))}
    </select>
  );

  return (
    <div className="pulse-tasks">
      <div className="pulse-task-add">
        <input
          className="pulse-task-add__title"
          placeholder="Add a task…"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void add();
          }}
        />
        <input className="pulse-task-add__time" type="time" title="Optional start time" value={time} onChange={(e) => setTime(e.target.value)} />
        <select className="pulse-task-add__dur" value={dur} onChange={(e) => setDur(Number(e.target.value))} title="Work duration">
          {DURATIONS.map((d) => (
            <option key={d.label} value={d.ms}>
              {d.label}
            </option>
          ))}
        </select>
        <button type="button" className="pulse-task-add__btn" onClick={() => void add()}>
          +
        </button>
      </div>

      {tasks.length === 0 && <p className="pulse-empty">No tasks yet. Add one above.</p>}

      {tasks.map((task) => {
        const startDue = task.startAt !== null && task.startAt <= now && !task.startAcked && task.status !== 'done';
        const endDue = task.status === 'active' && task.endAt !== null && task.endAt <= now && !task.endAcked;
        const needsAck = startDue || endDue;
        const pct =
          task.status === 'active' && task.endAt !== null
            ? Math.max(0, Math.min(100, Math.round((1 - (task.endAt - now) / task.durationMs) * 100)))
            : 0;

        return (
          <article key={task.id} className={`pulse-task pulse-task--${task.status} ${needsAck ? 'pulse-task--alert' : ''}`}>
            <div className="pulse-task__head">
              <span className="pulse-task__title">{task.title}</span>
              <button type="button" className="pulse-task__del" aria-label="Delete" onClick={() => void window.pulse.tasks.delete(task.id).then(setTasks)}>
                ×
              </button>
            </div>

            {startDue ? (
              <>
                <div className="pulse-alert__t">👋 time to start!</div>
                <div className="pulse-task__row">
                  <span className="pulse-task__meta" />
                  <button type="button" className="pulse-task__ack" onClick={() => void window.pulse.tasks.ack(task.id).then(setTasks)}>
                    Acknowledge
                  </button>
                </div>
              </>
            ) : endDue ? (
              <>
                <div className="pulse-alert__t">👋 time’s up!</div>
                <div className="pulse-task__row">
                  <button type="button" className="pulse-task__ack" onClick={() => void window.pulse.tasks.ack(task.id).then(setTasks)}>
                    Seen
                  </button>
                  <span className="pulse-task__meta" />
                  {durSelect(task, '+')}
                  <button type="button" className="pulse-task__ext" onClick={() => void window.pulse.tasks.extend(task.id, extendFor(task)).then(setTasks)}>
                    Extend
                  </button>
                  <button type="button" className="pulse-task__done" onClick={() => void window.pulse.tasks.complete(task.id).then(setTasks)}>
                    Done
                  </button>
                </div>
              </>
            ) : task.status === 'active' && task.endAt !== null ? (
              <>
                <div className="pulse-task__bar">
                  <i style={{ width: `${pct}%` }} />
                </div>
                <div className="pulse-task__row">
                  <span className="pulse-task__meta">{remainingLabel(task.endAt, now)}</span>
                  {durSelect(task, '+')}
                  <button type="button" className="pulse-task__ext" onClick={() => void window.pulse.tasks.extend(task.id, extendFor(task)).then(setTasks)}>
                    Extend
                  </button>
                  <button type="button" className="pulse-task__done" onClick={() => void window.pulse.tasks.complete(task.id).then(setTasks)}>
                    Done
                  </button>
                </div>
              </>
            ) : task.status === 'scheduled' ? (
              <div className="pulse-task__row">
                {task.startAt ? (
                  <span className="pulse-task__meta">
                    ⏰ starts {clockLabel(task.startAt)} · {durLabel(task.durationMs)}
                  </span>
                ) : (
                  <>
                    <span className="pulse-task__meta">no set time</span>
                    <button type="button" className="pulse-task__go" onClick={() => void window.pulse.tasks.start(task.id, task.durationMs).then(setTasks)}>
                      Start
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="pulse-task__meta" style={{ marginTop: 6, color: 'var(--green)' }}>
                ✓ done
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
