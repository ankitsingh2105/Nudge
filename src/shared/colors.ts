/** The colours you can pick in settings, for the panel's accent ("theme colour") and for the bot. */
export const COLOR_NAMES = ['green', 'orange', 'purple', 'blue', 'pink'] as const;
export type ColorName = (typeof COLOR_NAMES)[number];

/** `dark` / `light`: the accent as text on that panel theme. `bot`: the creature's body. */
export const COLORS: Record<ColorName, { dark: string; light: string; bot: string }> = {
  green: { dark: '#4ade80', light: '#15803d', bot: '#22c55e' },
  orange: { dark: '#fb923c', light: '#c2410c', bot: '#d97757' },
  purple: { dark: '#a78bfa', light: '#6d28d9', bot: '#8b5cf6' },
  blue: { dark: '#60a5fa', light: '#1d4ed8', bot: '#3b82f6' },
  pink: { dark: '#f472b6', light: '#be185d', bot: '#ec4899' },
};

export function asColor(value: unknown): ColorName {
  return COLOR_NAMES.includes(value as ColorName) ? (value as ColorName) : 'green';
}
