/**
 * The Pulse badge: a small blocky orange creature that is always gently moving
 * — bobbing, blinking, shuffling its legs (drawn here from scratch; it is not
 * anyone's mascot file). On a new item it waves
 * "hi" and pops a piece of mail. Self-contained DOM + CSS (styles in widget.css) — no
 * asset, no dependency. The window never moves; everything here is in-renderer.
 *
 * Contract mirrors digistay-desktop's badge: setCount never animates (only the
 * count number changes), notify() is the one thing that plays the animation, so
 * the "Ring on new" setting can gate it cleanly.
 */
export interface Badge {
  el: HTMLElement;
  count: number;
  setCount: (n: number) => void;
  notify: () => void;
  stop: () => void;
}

/**
 * The creature: a small blocky orange critter drawn on a pixel grid — a round
 * blob with two eyes and no legs. The CSS makes it breathe and squish, and blink.
 */
const CREATURE = `
  <g class="pulse-pet">
    <g class="pulse-pet__top">
      <rect x="28" y="24" width="44" height="10" />
      <rect x="20" y="34" width="60" height="38" />
      <rect x="28" y="72" width="44" height="8" />
      <g class="pulse-pet__eyes">
        <rect x="34" y="44" width="9" height="14" /><rect x="57" y="44" width="9" height="14" />
      </g>
    </g>
  </g>`;

export function createBadge(container: HTMLElement, size = 62): Badge {
  const el = document.createElement('div');
  el.className = 'pulse-badge';
  el.style.setProperty('--pulse-badge-size', `${size}px`);
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', 'Open Pulse');

  el.innerHTML = `
    <span class="pulse-badge__bubble" aria-hidden="true">hi!</span>
    <span class="pulse-badge__mail" aria-hidden="true">✉️</span>
    <svg class="pulse-badge__face" viewBox="0 0 100 100" aria-hidden="true">
      ${CREATURE}
    </svg>
    <span class="pulse-badge__hand" aria-hidden="true">👋</span>
    <span class="pulse-badge__count" data-show="false"></span>
  `;
  container.appendChild(el);

  const countEl = el.querySelector<HTMLElement>('.pulse-badge__count')!;
  let count = 0;
  let clearTimer = 0;

  function setCount(n: number): void {
    count = n;
    countEl.textContent = n > 99 ? '99+' : String(n);
    countEl.dataset.show = n > 0 ? 'true' : 'false';
  }

  function notify(): void {
    // Restart the animation even if it is mid-play: remove, force reflow, re-add.
    el.classList.remove('is-notifying');
    void el.offsetWidth;
    el.classList.add('is-notifying');
    window.clearTimeout(clearTimer);
    clearTimer = window.setTimeout(() => el.classList.remove('is-notifying'), 2200);
  }

  function stop(): void {
    window.clearTimeout(clearTimer);
    el.classList.remove('is-notifying');
  }

  return {
    el,
    get count() {
      return count;
    },
    setCount,
    notify,
    stop,
  };
}
