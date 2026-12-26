/**
 * The Tasks view. Add a task (name, when, duration). A timed task AUTO-STARTS
 * at its time and rings until you answer it; the same alarm runs when the work
 * session ends. Active tasks show a progress bar. A task with no time is a
 * plain to-do you Start by hand. "edit" on a row changes its name, and — until
 * it has started — its alarm time and session length.
 *
 * "When" is either a quick offset (in 5m / 15m / …) or a clock time. A clock
 * time that has already passed today means tomorrow — the form says so before
 * you add it, because a reminder silently scheduled for 1:30 AM tomorrow is
 * indistinguishable from a reminder that never fired.
 */
import { useEffect, useRef, useState } from 'react';
import type { Task, TaskEdit } from '../../shared/types';
import { Stopwatch } from './Stopwatch';

const DURATIONS = [
  { label: '30m', ms: 30 * 60_000 },
  { label: '1h', ms: 60 * 60_000 },
  { label: '2h', ms: 120 * 60_000 },
];

/** Quick "remind me in…" offsets, in minutes. */
const PRESETS = [5, 15, 30, 60];
const SNOOZE_MS = 5 * 60_000;

function startAtFromTime(hhmm: string, now: number): number | null {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  let t = d.getTime();
  if (t <= now) t += 24 * 3_600_000;
  return t;
}

const clockLabel = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const durLabel = (ms: number) => DURATIONS.find((d) => d.ms === ms)?.label ?? `${Math.round(ms / 60_000)}m`;
const presetLabel = (min: number) => (min < 60 ? `${min}m` : `${min / 60}h`);

/** "2:30 PM", or "tomorrow 1:30 AM" when it is not today. */
function whenLabel(ms: number, now: number): string {
  const sameDay = new Date(ms).toDateString() === new Date(now).toDateString();
  return sameDay ? clockLabel(ms) : `tomorrow ${clockLabel(ms)}`;
}

function remainingLabel(endAt: number, now: number): string {
  const sec = Math.round((endAt - now) / 1000);
  if (sec < 60) return `${Math.max(0, sec)}s left`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m left`;
  return `${Math.floor(min / 60)}h ${min % 60}m left`;
}

function countdownLabel(startAt: number, now: number): string {
  const sec = Math.max(0, Math.round((startAt - now) / 1000));
  if (sec < 60) return `in ${sec}s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `in ${min}m`;
  return `in ${Math.floor(min / 60)}h ${min % 60}m`;
}

/** A moment as the `HH:MM` a time input holds. */
function timeValue(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** The alarm choice in the edit form. `keep` = leave the saved time exactly as it is. */
type When = { kind: 'keep' } | { kind: 'none' } | { kind: 'in'; min: number } | { kind: 'at'; hhmm: string };

function TaskEditForm({
  task,
  now,
  onSave,
  onCancel,
}: {
  task: Task;
  now: number;
  onSave: (edit: TaskEdit) => void;
  onCancel: () => void;
}) {
  // Only a task that has not started can have its alarm and session changed.
  const timed = task.status === 'scheduled';
  const [title, setTitle] = useState(task.title);
  const [when, setWhen] = useState<When>(task.startAt === null ? { kind: 'none' } : { kind: 'keep' });
  const [dur, setDur] = useState(task.durationMs);

  const resolve = (at: number): number | null | undefined =>
    when.kind === 'keep'
      ? undefined
      : when.kind === 'none'
        ? null
        : when.kind === 'in'
          ? at + when.min * 60_000
          : startAtFromTime(when.hhmm, at);
  const preview = when.kind === 'keep' ? task.startAt : (resolve(now) ?? null);
  const shownTime = when.kind === 'at' ? when.hhmm : when.kind === 'keep' && task.startAt !== null ? timeValue(task.startAt) : '';

  const save = () => {
    if (title.trim() === '') return;
    onSave(timed ? { title, startAt: resolve(Date.now()), durationMs: dur } : { title });
  };

  return (
    <div className="pulse-task-edit">
      <input
        className="pulse-task-edit__title"
        aria-label="Task name"
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') save();
          if (e.key === 'Escape') onCancel();
        }}
      />

      {timed && (
        <>
          <div className="pulse-when" aria-label="Reminder">
            <button
              type="button"
              className={`pulse-when__preset ${when.kind === 'none' ? 'is-on' : ''}`}
              onClick={() => setWhen({ kind: 'none' })}
            >
              none
            </button>
            {PRESETS.map((min) => (
              <button
                key={min}
                type="button"
                className={`pulse-when__preset ${when.kind === 'in' && when.min === min ? 'is-on' : ''}`}
                onClick={() => setWhen({ kind: 'in', min })}
              >
                in {presetLabel(min)}
              </button>
            ))}
            <input
              className="pulse-task-add__time"
              type="time"
              title="…or at a clock time"
              value={shownTime}
              onChange={(e) => setWhen(e.target.value === '' ? { kind: 'none' } : { kind: 'at', hhmm: e.target.value })}
            />
          </div>
          <div className="pulse-when__echo">
            {preview !== null ? `⏰ alarm ${whenLabel(preview, now)} · ${durLabel(dur)} session` : 'no reminder — a plain to-do you start by hand'}
          </div>
        </>
      )}

      <div className="pulse-task__row">
        {timed && (
          <select className="pulse-task__dur" value={dur} onChange={(e) => setDur(Number(e.target.value))} title="Work duration">
            {!DURATIONS.some((d) => d.ms === dur) && <option value={dur}>{durLabel(dur)}</option>}
            {DURATIONS.map((d) => (
              <option key={d.label} value={d.ms}>
                {d.label}
              </option>
            ))}
          </select>
        )}
        <span className="pulse-task__meta">{timed ? '' : task.status === 'done' ? 'name only — this task is finished' : 'name only — this task is already running'}</span>
        <button type="button" className="pulse-task__done" disabled={title.trim() === ''} onClick={save}>
          save
        </button>
        <button type="button" className="pulse-task__ext" onClick={onCancel}>
          cancel
        </button>
      </div>
    </div>
  );
}

export function TaskView() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [title, setTitle] = useState('');
  const [time, setTime] = useState('');
  /** A chosen "in N minutes" offset; mutually exclusive with a clock time. */
  const [inMin, setInMin] = useState<number | null>(null);
  const [dur, setDur] = useState(DURATIONS[1].ms);
  const [now, setNow] = useState(Date.now());
  const extendDur = useRef<Record<string, number>>({});
  /** The task whose row is showing the edit form, if any. */
  const [editing, setEditing] = useState<string | null>(null);

  useEffect(() => {
    void window.pulse.tasks.list().then(setTasks);
    window.pulse.tasks.onRefresh(() => void window.pulse.tasks.list().then(setTasks));
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const startAt = inMin !== null ? now + inMin * 60_000 : startAtFromTime(time, now);

  async function add() {
    if (title.trim() === '') return;
    const at = inMin !== null ? Date.now() + inMin * 60_000 : startAtFromTime(time, Date.now());
    setTasks(await window.pulse.tasks.add(title, at, dur));
    setTitle('');
    setTime('');
    setInMin(null);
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
      <Stopwatch />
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
        <select className="pulse-task-add__dur" value={dur} onChange={(e) => setDur(Number(e.target.value))} title="Work duration">
          {DURATIONS.map((d) => (
            <option key={d.label} value={d.ms}>
              {d.label}
            </option>
          ))}
        </select>
        <button type="button" className="pulse-task-add__btn" disabled={title.trim() === ''} onClick={() => void add()}>
          add
        </button>
      </div>

      <div className="pulse-when">
        <span className="pulse-when__label">remind</span>
        {PRESETS.map((min) => (
          <button
            key={min}
            type="button"
            className={`pulse-when__preset ${inMin === min ? 'is-on' : ''}`}
            onClick={() => {
              setInMin(inMin === min ? null : min);
              setTime('');
            }}
          >
            in {presetLabel(min)}
          </button>
        ))}
        <input
          className="pulse-task-add__time"
          type="time"
          title="…or at a clock time"
          value={time}
          onChange={(e) => {
            setTime(e.target.value);
            setInMin(null);
          }}
        />
      </div>
      <div className="pulse-when__echo">
        {startAt !== null ? `⏰ alarm ${whenLabel(startAt, now)} · ${durLabel(dur)} session` : 'no reminder — a plain to-do you start by hand'}
      </div>

      {tasks.length === 0 && <p className="pulse-empty">— no tasks yet —</p>}

      {tasks.map((task) => {
        const startDue = task.startAt !== null && task.startAt <= now && !task.startAcked && task.status !== 'done';
        const endDue = task.status === 'active' && task.endAt !== null && task.endAt <= now && !task.endAcked;
        const needsAck = startDue || endDue;
        const pct =
          task.status === 'active' && task.endAt !== null
            ? Math.max(0, Math.min(100, Math.round((1 - (task.endAt - now) / task.durationMs) * 100)))
            : 0;

        if (editing === task.id) {
          return (
            <article key={task.id} className={`pulse-task pulse-task--${task.status}`}>
              <TaskEditForm
                task={task}
                now={now}
                onCancel={() => setEditing(null)}
                onSave={(edit) => {
                  setEditing(null);
                  void window.pulse.tasks.edit(task.id, edit).then(setTasks);
                }}
              />
            </article>
          );
        }

        return (
          <article key={task.id} className={`pulse-task pulse-task--${task.status} ${needsAck ? 'pulse-task--alert' : ''}`}>
            <div className="pulse-task__head">
              <span className="pulse-task__title">{task.title}</span>
              <button type="button" className="pulse-task__edit" onClick={() => setEditing(task.id)}>
                edit
              </button>
              <button type="button" className="pulse-task__del" aria-label="Delete" onClick={() => void window.pulse.tasks.delete(task.id).then(setTasks)}>
                ×
              </button>
            </div>

            {startDue ? (
              <>
                <div className="pulse-alert__t">time to start</div>
                <div className="pulse-task__row">
                  <button type="button" className="pulse-task__ack" onClick={() => void window.pulse.tasks.ack(task.id).then(setTasks)}>
                    start now
                  </button>
                  <button type="button" className="pulse-task__ext" onClick={() => void window.pulse.tasks.snooze(task.id, SNOOZE_MS).then(setTasks)}>
                    snooze 5m
                  </button>
                  <span className="pulse-task__meta" />
                  <button type="button" className="pulse-task__done" onClick={() => void window.pulse.tasks.complete(task.id).then(setTasks)}>
                    done
                  </button>
                </div>
              </>
            ) : endDue ? (
              <>
                <div className="pulse-alert__t">time’s up</div>
                <div className="pulse-task__row">
                  <button type="button" className="pulse-task__done" onClick={() => void window.pulse.tasks.complete(task.id).then(setTasks)}>
                    done
                  </button>
                  <button type="button" className="pulse-task__ack" onClick={() => void window.pulse.tasks.ack(task.id).then(setTasks)}>
                    stop ringing
                  </button>
                  <span className="pulse-task__meta" />
                  {durSelect(task, '+')}
                  <button type="button" className="pulse-task__ext" onClick={() => void window.pulse.tasks.extend(task.id, extendFor(task)).then(setTasks)}>
                    extend
                  </button>
                </div>
              </>
            ) : task.status === 'active' && task.endAt !== null ? (
              <>
                <div className="pulse-task__bar">
                  <b>{'█'.repeat(Math.round(pct / 5))}</b>
                  {'·'.repeat(20 - Math.round(pct / 5))}
                  <span className="pulse-task__pct">{pct}%</span>
                </div>
                <div className="pulse-task__row">
                  <span className="pulse-task__meta">{remainingLabel(task.endAt, now)}</span>
                  {durSelect(task, '+')}
                  <button type="button" className="pulse-task__ext" onClick={() => void window.pulse.tasks.extend(task.id, extendFor(task)).then(setTasks)}>
                    extend
                  </button>
                  <button type="button" className="pulse-task__done" onClick={() => void window.pulse.tasks.complete(task.id).then(setTasks)}>
                    done
                  </button>
                </div>
              </>
            ) : task.status === 'scheduled' ? (
              <div className="pulse-task__row">
                {task.startAt ? (
                  <span className="pulse-task__meta">
                    ⏰ {whenLabel(task.startAt, now)} ({countdownLabel(task.startAt, now)}) · {durLabel(task.durationMs)}
                  </span>
                ) : (
                  <>
                    <span className="pulse-task__meta">no set time</span>
                    <button type="button" className="pulse-task__go" onClick={() => void window.pulse.tasks.start(task.id, task.durationMs).then(setTasks)}>
                      start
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
