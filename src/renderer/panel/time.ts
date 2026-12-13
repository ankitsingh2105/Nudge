/** A compact relative time ("3m", "2h", "Apr 4") for a Unix-ms timestamp. */
export function timeAgo(tsMs: number, now: number = Date.now()): string {
  const sec = Math.max(0, Math.round((now - tsMs) / 1000));
  if (sec < 60) return 'now';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h`;
  const day = Math.round(hr / 24);
  if (day < 7) return `${day}d`;
  return new Date(tsMs).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
