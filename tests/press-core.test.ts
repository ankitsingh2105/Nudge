import { describe, expect, it } from 'vitest';
import { IDLE, pressDown, pressMove, pressUp } from '../src/shared/press-core';

const LEFT = 1;

describe('badge press: click vs drag', () => {
  it('a press and release without moving is a click', () => {
    const held = pressDown(IDLE, 98, 37);
    const up = pressUp(held);
    expect(up.click).toBe(true);
    expect(up.action).toBe('none');
    expect(up.next).toEqual(IDLE);
  });

  it('a few pixels of hand jitter is still a click', () => {
    const held = pressDown(IDLE, 98, 37);
    const moved = pressMove(held, 100, 39, LEFT);
    expect(moved.action).toBe('none');
    expect(pressUp(moved.next).click).toBe(true);
  });

  it('moving past the threshold starts one drag, and the release ends it without a click', () => {
    const held = pressDown(IDLE, 98, 37);
    const moved = pressMove(held, 110, 37, LEFT);
    expect(moved.action).toBe('dragStart');
    expect(pressMove(moved.next, 150, 60, LEFT).action).toBe('none');
    const up = pressUp(moved.next);
    expect(up.action).toBe('dragEnd');
    expect(up.click).toBe(false);
    expect(up.next).toEqual(IDLE);
  });

  it('a release with nothing held does nothing', () => {
    const up = pressUp(IDLE);
    expect(up.action).toBe('none');
    expect(up.click).toBe(false);
  });
});

describe('badge press: a lost mouse-up must not leave the badge glued to the pointer', () => {
  it('moving with no button held ends a drag whose release never arrived', () => {
    const dragging = pressMove(pressDown(IDLE, 98, 37), 140, 37, LEFT).next;
    const healed = pressMove(dragging, 300, 200, 0);
    expect(healed.action).toBe('dragEnd');
    expect(healed.next).toEqual(IDLE);
  });

  it('moving with no button held drops a press whose release never arrived', () => {
    const held = pressDown(IDLE, 98, 37);
    const healed = pressMove(held, 99, 37, 0);
    expect(healed.action).toBe('none');
    expect(healed.next).toEqual(IDLE);
    // …so a later move with the button down cannot start a phantom drag.
    expect(pressMove(healed.next, 200, 200, LEFT).action).toBe('none');
  });

  it('a second press during an open drag keeps the drag, so its release still ends it', () => {
    const dragging = pressMove(pressDown(IDLE, 98, 37), 140, 37, LEFT).next;
    const pressedAgain = pressDown(dragging, 102, 40);
    const up = pressUp(pressedAgain);
    expect(up.action).toBe('dragEnd');
    expect(up.click).toBe(false);
  });

  it('an idle pointer moving with no button held is left alone', () => {
    const moved = pressMove(IDLE, 10, 10, 0);
    expect(moved.action).toBe('none');
    expect(moved.next).toEqual(IDLE);
  });
});
