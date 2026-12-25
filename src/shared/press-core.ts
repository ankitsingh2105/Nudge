/**
 * Click-versus-drag for the badge, as a pure state machine.
 *
 * The badge window turns click-through whenever the pointer is off the badge,
 * and other things can press a mouse button too, so a mouse-up can go missing.
 * The old inline version then left the main process dragging: the badge stayed
 * glued to the pointer for up to a minute and swallowed clicks. Two rules here
 * close that: a move with no button held ends whatever is still open, and a
 * press during an open drag keeps the drag so its release still ends it.
 */
export const DRAG_THRESHOLD = 4;

export interface Press {
  /** Where the button went down, in window coordinates; null when not held. */
  at: { x: number; y: number } | null;
  /** True from the move that started a drag until it is ended. */
  dragging: boolean;
}

export type PressAction = 'none' | 'dragStart' | 'dragEnd';

export const IDLE: Press = { at: null, dragging: false };

export function pressDown(state: Press, x: number, y: number): Press {
  return { at: { x, y }, dragging: state.dragging };
}

/** `buttons` is MouseEvent.buttons — bit 0 is the left button. */
export function pressMove(
  state: Press,
  x: number,
  y: number,
  buttons: number,
): { next: Press; action: PressAction } {
  if ((buttons & 1) === 0) {
    if (state.at === null && !state.dragging) return { next: state, action: 'none' };
    return { next: IDLE, action: state.dragging ? 'dragEnd' : 'none' };
  }
  if (state.at === null || state.dragging) return { next: state, action: 'none' };
  const moved =
    Math.abs(x - state.at.x) >= DRAG_THRESHOLD || Math.abs(y - state.at.y) >= DRAG_THRESHOLD;
  if (!moved) return { next: state, action: 'none' };
  return { next: { at: state.at, dragging: true }, action: 'dragStart' };
}

export function pressUp(state: Press): { next: Press; action: PressAction; click: boolean } {
  return {
    next: IDLE,
    action: state.dragging ? 'dragEnd' : 'none',
    click: state.at !== null && !state.dragging,
  };
}
