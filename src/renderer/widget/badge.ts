/**
 * The Pulse badge: a friendly resting face that, on a new item, waves "hi" and
 * pops a piece of mail. Self-contained DOM + CSS (styles in widget.css) — no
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

export function createBadge(container: HTMLElement, size = 62): Badge {
  const el = document.createElement('div');
  el.className = 'pulse-badge';
  el.style.setProperty('--pulse-badge-size', `${size}px`);
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', 'Open Pulse');

  el.innerHTML = `
    <span class="pulse-badge__bubble" aria-hidden="true">hi!</span>
    <span class="pulse-badge__mail" aria-hidden="true">✉️</span>
    <span class="pulse-badge__face" aria-hidden="true">🙂</span>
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
