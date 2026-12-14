/**
 * Widget renderer.
 *
 * The main process owns where the window is and when it moves; this file owns
 * what the badge does. The badge shows a resting face and, on `widget:alert`,
 * waves "hi" and pops a piece of mail. `widget:count` only updates the number —
 * it never animates, so the "Ring on new" setting cleanly gates the wave.
 */
import './widget.css';
import { BADGE_EDGE_GAP, BADGE_LAP } from '../../shared/config';
import { createBadge } from './badge';

const BADGE_SIZE = 62;
const DRAG_THRESHOLD = 4;
const HIT_PAD = 8;

let prefs = { ringOnAlert: true, sound: false };

const badge = createBadge(document.body, BADGE_SIZE);

/** A two-note chime, synthesised rather than shipped (no asset, no licence). */
function chime(): void {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    for (const [freq, at] of [[1318.5, 0], [1760, 0.08]] as const) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now + at);
      gain.gain.exponentialRampToValueAtTime(0.18, now + at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.55);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + at);
      osc.stop(now + at + 0.6);
    }
    window.setTimeout(() => void ctx.close(), 1200);
  } catch {
    // No audio device — never let a missing speaker stop the animation.
  }
}

/** Pushes the badge against the corner it is docked to (mirrors the main process). */
function dockBadgeTo(corner: string): void {
  const b = badge.el.getBoundingClientRect().width || BADGE_SIZE;
  for (const side of ['top', 'right', 'bottom', 'left']) badge.el.style.removeProperty(side);
  const [vertical, horizontal] = corner.split('-');
  badge.el.style.setProperty(vertical === 'top' ? 'top' : 'bottom', `${BADGE_EDGE_GAP}px`);
  badge.el.style.setProperty(
    horizontal === 'left' ? 'left' : 'right',
    `${Math.round(b * (horizontal === 'left' ? BADGE_LAP.left : BADGE_LAP.right))}px`,
  );
}

dockBadgeTo('bottom-right');

window.pulse.widget.onCount((n) => badge.setCount(n));

window.pulse.widget.onAlert((opts) => {
  // A task reminder (force) always chimes and waves; a feed alert honours the
  // user's sound / ring-on-new settings.
  const force = opts?.force === true;
  if (force || prefs.sound) chime();
  if (force || prefs.ringOnAlert) badge.notify();
});

window.pulse.widget.onSettings((settings) => {
  prefs = { ringOnAlert: settings.ringOnAlert, sound: settings.sound };
});

window.pulse.widget.onCorner((corner) => {
  document.body.dataset.corner = corner;
  dockBadgeTo(corner);
});

window.pulse.widget.onEdge((edge) => {
  document.body.dataset.edge = edge;
});

window.pulse.widget.onBadgeSize((px) => {
  badge.el.style.setProperty('--pulse-badge-size', `${px}px`);
});

// --- Click vs drag, and hover reporting (ported from digistay-desktop) ---
let press: { x: number; y: number } | null = null;
let draggedThisPress = false;

badge.el.addEventListener('mousedown', (event) => {
  if (event.button !== 0) return;
  press = { x: event.clientX, y: event.clientY };
  draggedThisPress = false;
});

badge.el.addEventListener('click', () => {
  if (draggedThisPress) return;
  window.pulse.widget.openPanel();
});

document.addEventListener('mousemove', (event) => {
  if (press === null || draggedThisPress) return;
  if (Math.abs(event.clientX - press.x) < DRAG_THRESHOLD && Math.abs(event.clientY - press.y) < DRAG_THRESHOLD) return;
  draggedThisPress = true;
  window.pulse.widget.dragStart(press.x, press.y);
});

document.addEventListener('mouseup', () => {
  if (press === null) return;
  press = null;
  if (draggedThisPress) window.pulse.widget.dragEnd();
});

let overBadge = false;
document.addEventListener('mousemove', (event) => {
  const box = badge.el.getBoundingClientRect();
  const inside =
    event.clientX >= box.left - HIT_PAD &&
    event.clientX <= box.right + HIT_PAD &&
    event.clientY >= box.top - HIT_PAD &&
    event.clientY <= box.bottom + HIT_PAD;
  if (inside === overBadge) return;
  overBadge = inside;
  window.pulse.widget.reportHover(inside);
});

document.addEventListener('mouseleave', () => {
  if (!overBadge) return;
  overBadge = false;
  window.pulse.widget.reportHover(false);
});
