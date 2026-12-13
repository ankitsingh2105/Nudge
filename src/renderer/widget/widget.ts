/**
 * Widget renderer (Task 1 placeholder).
 *
 * The main process owns where the window is and when it moves; this file owns
 * what the badge shows and the gestures on it. The badge here is a plain dot
 * with an unread-count bubble — the animated wave + mail artwork replaces it in
 * Task 8, driven by the same two signals: `widget:count` and `widget:alert`.
 */
import './widget.css';
import { BADGE_EDGE_GAP, BADGE_LAP } from '../../shared/config';

const DRAG_THRESHOLD = 4;
const HIT_PAD = 8;

const badge = document.createElement('div');
badge.id = 'badge';
const count = document.createElement('span');
count.id = 'count';
badge.appendChild(count);
document.body.appendChild(badge);

/** Pushes the badge against the corner it is docked to (mirrors the main process). */
function dockBadgeTo(corner: string): void {
  const b = badge.getBoundingClientRect().width || 62;
  for (const side of ['top', 'right', 'bottom', 'left']) badge.style.removeProperty(side);
  const [vertical, horizontal] = corner.split('-');
  badge.style.setProperty(vertical === 'top' ? 'top' : 'bottom', `${BADGE_EDGE_GAP}px`);
  badge.style.setProperty(
    horizontal === 'left' ? 'left' : 'right',
    `${Math.round(b * (horizontal === 'left' ? BADGE_LAP.left : BADGE_LAP.right))}px`,
  );
}

dockBadgeTo('bottom-right');

window.pulse.widget.onCount((n) => {
  count.textContent = String(n);
  count.dataset.show = n > 0 ? 'true' : 'false';
});

window.pulse.widget.onAlert(() => {
  // Task 8 replaces this with the wave + mail animation.
  badge.animate(
    [{ transform: 'translateY(0)' }, { transform: 'translateY(-6px)' }, { transform: 'translateY(0)' }],
    { duration: 300, iterations: 2 },
  );
});

window.pulse.widget.onCorner((corner) => {
  document.body.dataset.corner = corner;
  dockBadgeTo(corner);
});

window.pulse.widget.onEdge((edge) => {
  document.body.dataset.edge = edge;
});

// --- Click vs drag, and hover reporting (ported from digistay-desktop) ---
let press: { x: number; y: number } | null = null;
let draggedThisPress = false;

badge.addEventListener('mousedown', (event) => {
  if (event.button !== 0) return;
  press = { x: event.clientX, y: event.clientY };
  draggedThisPress = false;
});

badge.addEventListener('click', () => {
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
  const box = badge.getBoundingClientRect();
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
