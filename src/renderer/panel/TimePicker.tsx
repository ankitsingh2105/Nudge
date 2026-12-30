import { useEffect, useRef, useState } from 'react';

/**
 * A clock-time picker in the panel's own style, in place of <input type="time">,
 * whose native macOS popup is a white, system-blue wheel that matches nothing here.
 * value and onChange use "HH:MM" (24-hour), or '' for no time.
 */
const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);
const pad = (n: number): string => String(n).padStart(2, '0');

export function parseHHMM(v: string): { h12: number; min: number; pm: boolean } | null {
  const m = /^(\d{2}):(\d{2})$/.exec(v);
  if (m === null) return null;
  const h = Number(m[1]);
  return { h12: h % 12 === 0 ? 12 : h % 12, min: Number(m[2]), pm: h >= 12 };
}

export function toHHMM(h12: number, min: number, pm: boolean): string {
  return `${pad((h12 % 12) + (pm ? 12 : 0))}:${pad(min)}`;
}

export function labelHHMM(v: string): string {
  const p = parseHHMM(v);
  return p === null ? '' : `${p.h12}:${pad(p.min)} ${p.pm ? 'pm' : 'am'}`;
}

export function TimePicker({
  value,
  onChange,
  className = '',
  placeholder = 'at…',
  title,
}: {
  value: string;
  onChange: (hhmm: string) => void;
  className?: string;
  placeholder?: string;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const cur = parseHHMM(value);
  const nowPm = new Date().getHours() >= 12;
  const h12 = cur?.h12 ?? null;
  const min = cur?.min ?? null;
  const pm = cur?.pm ?? nowPm;

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent): void => {
      if (box.current !== null && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const set = (h: number | null, m: number | null, p: boolean): void => onChange(toHHMM(h ?? 9, m ?? 0, p));

  return (
    <span className="pulse-tp" ref={box}>
      <button
        type="button"
        className={`pulse-tp__btn ${cur !== null ? 'is-on' : ''} ${className}`}
        title={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {cur !== null ? labelHHMM(value) : placeholder}
      </button>
      {open && (
        <span className="pulse-tp__pop" role="dialog" aria-label="Pick a time">
          <span className="pulse-tp__label">hour</span>
          <span className="pulse-tp__grid">
            {HOURS.map((h) => (
              <button key={h} type="button" className={`pulse-tp__cell ${h === h12 ? 'is-on' : ''}`} onClick={() => set(h, min, pm)}>
                {h}
              </button>
            ))}
          </span>
          <span className="pulse-tp__label">minute</span>
          <span className="pulse-tp__grid">
            {MINUTES.map((m) => (
              <button key={m} type="button" className={`pulse-tp__cell ${m === min ? 'is-on' : ''}`} onClick={() => set(h12, m, pm)}>
                :{pad(m)}
              </button>
            ))}
          </span>
          <span className="pulse-tp__foot">
            <button type="button" className={`pulse-tp__cell ${cur !== null && !pm ? 'is-on' : ''}`} onClick={() => set(h12, min, false)}>
              am
            </button>
            <button type="button" className={`pulse-tp__cell ${cur !== null && pm ? 'is-on' : ''}`} onClick={() => set(h12, min, true)}>
              pm
            </button>
            <span className="pulse-tp__spacer" />
            {cur !== null && (
              <button
                type="button"
                className="pulse-tp__text"
                onClick={() => {
                  onChange('');
                  setOpen(false);
                }}
              >
                clear
              </button>
            )}
            <button type="button" className="pulse-tp__text pulse-tp__done" onClick={() => setOpen(false)}>
              done
            </button>
          </span>
        </span>
      )}
    </span>
  );
}
