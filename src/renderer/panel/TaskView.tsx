/**
 * The Tasks view: add a task (name + optional start time), then run it through
 * its lifecycle — Start (pick a duration) → at the end, Extend or Mark done.
 * The badge waves and a Mac notification fires at each reminder; this view just
 * lets you act on them.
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
  if (t < Date.now()) t += 24 * 3_600_000; // already passed today → tomorrow
  return t;
}

function clockLabel(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function remainingLabel(endAt: number, now: number): string {
  const sec = Math.round((endAt - now) / 1000);
  if (sec <= 0) {
    const over = Math.abs(sec);
    return over < 60 ? 'time’s up' : `${Math.round(over / 60)}m over`;
  }
  if (sec < 60) return `${sec}s left`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m left`;
  return `${Math.floor(min / 60)}h ${min % 60}m left`;
}

export function TaskView() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [title, setTitle] = useState('');
  const [time, setTime] = useState('');
  const [now, setNow] = useState(Date.now());
  const durations = useRef<Record<string, number>>({});

  useEffect(() => {
    void window.pulse.tasks.list().then(setTasks);
    window.pulse.tasks.onRefresh(() => void window.pulse.tasks.list().then(setTasks));
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  async function add() {
    if (title.trim() === '') return;
    setTasks(await window.pulse.tasks.add(title, startAtFromTime(time)));
    setTitle('');
    setTime('');
  }

  const durationFor = (id: string) => durations.current[id] ?? DURATIONS[1].ms;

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
        <input
          className="pulse-task-add__time"
          type="time"
          title="Optional start time"
          value={time}
          onChange={(e) => setTime(e.target.value)}
        />
        <button type="button" className="pulse-task-add__btn" onClick={() => void add()}>
          Add
        </button>
      </div>

      {tasks.length === 0 && <p className="pulse-empty">No tasks yet. Add one above.</p>}

      {tasks.map((task) => (
        <article key={task.id} className={`pulse-task pulse-task--${task.status}`}>
          <div className="pulse-task__head">
            <span className="pulse-task__title">{task.title}</span>
            <button
              type="button"
              className="pulse-task__del"
              aria-label="Delete"
              onClick={() => void window.pulse.tasks.delete(task.id).then(setTasks)}
            >
              ×
            </button>
          </div>

          {task.status === 'scheduled' && (
            <div className="pulse-task__row">
              <span className="pulse-task__meta">
                {task.startAt ? `starts ${clockLabel(task.startAt)}` : 'no set time'}
              </span>
              <select
                className="pulse-task__dur"
                defaultValue={DURATIONS[1].ms}
                onChange={(e) => (durations.current[task.id] = Number(e.target.value))}
              >
                {DURATIONS.map((d) => (
                  <option key={d.label} value={d.ms}>
                    {d.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="pulse-task__go"
                onClick={() => void window.pulse.tasks.start(task.id, durationFor(task.id)).then(setTasks)}
              >
                Start
              </button>
            </div>
          )}

          {task.status === 'active' && task.endAt !== null && (
            <div className="pulse-task__row">
              <span className={`pulse-task__meta ${task.endAt <= now ? 'pulse-task__meta--over' : ''}`}>
                {remainingLabel(task.endAt, now)}
              </span>
              <select
                className="pulse-task__dur"
                defaultValue={DURATIONS[1].ms}
                onChange={(e) => (durations.current[task.id] = Number(e.target.value))}
              >
                {DURATIONS.map((d) => (
                  <option key={d.label} value={d.ms}>
                    +{d.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="pulse-task__ext"
                onClick={() => void window.pulse.tasks.extend(task.id, durationFor(task.id)).then(setTasks)}
              >
                Extend
              </button>
              <button
                type="button"
                className="pulse-task__done"
                onClick={() => void window.pulse.tasks.complete(task.id).then(setTasks)}
              >
                Done
              </button>
            </div>
          )}

          {task.status === 'done' && <span className="pulse-task__meta">done ✓</span>}
        </article>
      ))}
    </div>
  );
}
