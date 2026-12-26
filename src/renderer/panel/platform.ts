/**
 * Which operating system the panel is running on, asked from the main process
 * once and shared by every component. Until the answer arrives it reads as
 * macOS, so nothing on a Mac ever changes. The same value is put on <html> as
 * `data-platform`, which panel.css uses for its Windows-only rules.
 */
import { useEffect, useState } from 'react';

let known: string | null = null;
let asking: Promise<string> | null = null;

function ask(): Promise<string> {
  asking ??= window.pulse.app
    .info()
    .then((info) => info.platform)
    // If the question fails the panel simply stays on the macOS wording.
    .catch(() => 'darwin')
    .then((platform) => {
      known = platform;
      document.documentElement.dataset.platform = platform;
      return platform;
    });
  return asking;
}

/** True on macOS (and until the platform is known). */
export function useIsMac(): boolean {
  const [platform, setPlatform] = useState<string>(known ?? 'darwin');
  useEffect(() => {
    let alive = true;
    void ask().then((p) => {
      if (alive) setPlatform(p);
    });
    return () => {
      alive = false;
    };
  }, []);
  return platform === 'darwin';
}
