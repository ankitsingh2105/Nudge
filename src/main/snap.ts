/**
 * Where a dragged widget lands. Pure maths, no Electron — copied from
 * digistay-desktop. Output is the {edge, offsetRatio} pair the window is
 * positioned from.
 */
import type { WidgetEdge } from '../shared/types';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Dock {
  edge: WidgetEdge;
  /** 0..1 along that edge, where 0 is the top/left end. */
  offsetRatio: number;
}

export function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.min(Math.max(ratio, 0), 1);
}

function ratioAlong(position: number, areaStart: number, areaSize: number, windowSize: number): number {
  const travel = areaSize - windowSize;
  if (travel <= 0) return 0.5;
  return clampRatio((position - areaStart) / travel);
}

export function nearestDock(bounds: Rect, area: Rect): Dock {
  const centreX = bounds.x + bounds.width / 2;
  const centreY = bounds.y + bounds.height / 2;

  const distances: { edge: WidgetEdge; distance: number }[] = [
    { edge: 'left', distance: centreX - area.x },
    { edge: 'right', distance: area.x + area.width - centreX },
    { edge: 'top', distance: centreY - area.y },
    { edge: 'bottom', distance: area.y + area.height - centreY },
  ];

  const closest = distances.reduce((best, next) => (next.distance < best.distance ? next : best));

  const offsetRatio =
    closest.edge === 'left' || closest.edge === 'right'
      ? ratioAlong(bounds.y, area.y, area.height, bounds.height)
      : ratioAlong(bounds.x, area.x, area.width, bounds.width);

  return { edge: closest.edge, offsetRatio };
}
