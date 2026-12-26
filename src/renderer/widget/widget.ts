/**
 * Widget renderer.
 *
 * The main process owns where the window is and when it moves; this file owns
 * what the badge does. The badge shows a resting face; on an alert it waves,
 * rings, and a line of text next to it says what the alert is ("hi! you have a
 * meet to join"). `widget:count` only updates the number — it never animates,
 * so the "Ring on new" setting cleanly gates the movement.
 */
import { asColor, COLORS } from '../../shared/colors';
import './widget.css';
import { BADGE_EDGE_GAP, BADGE_LAP } from '../../shared/config';
import { IDLE, pressDown, pressMove, pressUp } from '../../shared/press-core';
import type { PressAction } from '../../shared/press-core';
import { createBadge } from './badge';

// Marks the page on Windows, where widget.css switches the drag region off.
document.documentElement.classList.toggle('is-win', navigator.userAgent.includes('Windows'));

const BADGE_SIZE = 78;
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

/**
 * The task alarm: four loud double-beeps over ~2.4s. Deliberately not the feed
 * chime — that is one soft 0.6s note, fine for "a message arrived" and useless
 * as a reminder you are meant to act on. It repeats with every nag until the
 * task is acknowledged.
 */
function alarm(): void {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    for (let burst = 0; burst < 4; burst += 1) {
      for (const [freq, offset] of [[880, 0], [1174.7, 0.16]] as const) {
        const at = now + burst * 0.6 + offset;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.6, at + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.15);
        osc.connect(gain).connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 0.17);
      }
    }
    window.setTimeout(() => void ctx.close(), 3200);
  } catch {
    // No audio device — the panel and the badge still show the reminder.
  }
}

let alarmTimer = 0;

/** A pulsing ring for a few seconds, so the corner of the screen visibly moves. */
function ring(): void {
  badge.notify();
  badge.el.classList.add('is-alarming');
  window.clearTimeout(alarmTimer);
  alarmTimer = window.setTimeout(() => badge.el.classList.remove('is-alarming'), 6000);
}

// The line of text next to the badge. It is drawn in the transparent part of
// the window, above the badge (below it when docked to the top of the screen).
const sayEl = document.createElement('div');
sayEl.className = 'pulse-say';
sayEl.setAttribute('role', 'status');
const sayText = document.createElement('span');
sayText.className = 'pulse-say__text';
sayEl.appendChild(sayText);
document.body.appendChild(sayEl);
document.body.dataset.corner = 'bottom-right';
document.body.style.setProperty('--pulse-badge-size', `${BADGE_SIZE}px`);

/** Long enough to read from across the desk; an alarm repeats it with every ring. */
const SAY_MS = 12_000;
let sayTimer = 0;

function hush(): void {
  window.clearTimeout(sayTimer);
  sayEl.classList.remove('is-on');
  document.body.classList.remove('is-saying');
}

/**
 * Shrink the bubble to its longest line. Wrapped text otherwise keeps the box
 * at its full allowed width, leaving a wide empty band beside the words.
 */
function hugText(): void {
  sayText.style.width = '';
  const range = document.createRange();
  range.selectNodeContents(sayText);
  const lines = [...range.getClientRects()];
  if (lines.length === 0) return;
  // The bubble may be mid-animation (scaled); measure in unscaled pixels.
  const scale = sayText.getBoundingClientRect().width / sayText.offsetWidth || 1;
  const widest = Math.max(...lines.map((r) => r.width)) / scale;
  sayText.style.width = `${Math.ceil(widest) + 1}px`;
}

function say(text: string | undefined): void {
  if (text === undefined || text === '') return;
  sayText.textContent = text;
  hugText();
  sayEl.classList.add('is-on');
  document.body.classList.add('is-saying');
  window.clearTimeout(sayTimer);
  sayTimer = window.setTimeout(hush, SAY_MS);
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
  if (force || prefs.ringOnAlert) {
    ring();
    say(opts?.text);
  }
});

window.pulse.widget.onAlarm((text) => {
  alarm();
  ring();
  say(text);
});

window.pulse.widget.onSettings((settings) => {
  prefs = { ringOnAlert: settings.ringOnAlert, sound: settings.sound };
  document.body.style.setProperty('--pulse-bot', COLORS[asColor(settings.botColor)].bot);
});

window.pulse.widget.onCorner((corner) => {
  document.body.dataset.corner = corner;
  dockBadgeTo(corner);
});

window.pulse.widget.onEdge((edge) => {
  document.body.dataset.edge = edge;
});

window.pulse.widget.onBadgeSize((px) => {
  document.body.style.setProperty('--pulse-badge-size', `${px}px`);
  badge.el.style.setProperty('--pulse-badge-size', `${px}px`);
});

// --- Click vs drag (rules in shared/press-core), and hover reporting ---
let press = IDLE;
/** Whether the press that just ended was a drag — its click must not open the panel. */
let lastPressDragged = false;

function run(action: PressAction): void {
  if (action === 'dragStart' && press.at !== null) window.pulse.widget.dragStart(press.at.x, press.at.y);
  if (action === 'dragEnd') window.pulse.widget.dragEnd();
}

badge.el.addEventListener('mousedown', (event) => {
  if (event.button !== 0) return;
  press = pressDown(press, event.clientX, event.clientY);
});

badge.el.addEventListener('click', () => {
  if (lastPressDragged) return;
  hush(); // the click answers the alert
  window.pulse.widget.openPanel();
});

document.addEventListener('mousemove', (event) => {
  const step = pressMove(press, event.clientX, event.clientY, event.buttons);
  press = step.next;
  run(step.action);
});

document.addEventListener('mouseup', (event) => {
  if (event.button !== 0) return;
  const step = pressUp(press);
  press = step.next;
  lastPressDragged = !step.click;
  run(step.action);
});

let overBadge = false;
document.addEventListener('mousemove', (event) => {
  const box = badge.el.getBoundingClientRect();
  const inside =
    event.clientX >= box.left - HIT_PAD &&
    event.clientX <= box.right + HIT_PAD &&
    event.clientY >= box.top - HIT_PAD &&
    event.clientY <= box.bottom + HIT_PAD;
  // While the button is held the window must stay solid: going click-through
  // mid-press sends the mouse-up to whatever is underneath instead of here.
  if (!inside && press.at !== null) return;
  if (inside === overBadge) return;
  overBadge = inside;
  window.pulse.widget.reportHover(inside);
});

document.addEventListener('mouseleave', () => {
  if (!overBadge || press.at !== null) return;
  overBadge = false;
  window.pulse.widget.reportHover(false);
});
