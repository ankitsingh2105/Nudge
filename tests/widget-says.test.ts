import { describe, expect, test } from 'vitest';
import { feedAlert, parseSlots, reminderDue, SAYS, VIEW_FOR } from '../src/shared/widget-says';

const at = (h: number, m: number, s = 0, day = 24) => new Date(2026, 11, day, h, m, s).getTime();
const SLOTS = [600, 660]; // 10:00 and 11:00
const GRACE = 30 * 60_000;

describe('what the widget says', () => {
  test('each kind of alert has its own line and its own tab', () => {
    expect(SAYS.meeting).toBe('hi! you have a meet to join');
    expect(SAYS.clickup).toBe('hi! you have a new ClickUp notification');
    expect(SAYS.slack).toBe('hi! you have a new Slack notification');
    expect(VIEW_FOR).toEqual({ meeting: 'calendar', task: 'tasks', slack: 'slack', clickup: 'clickup', trending: 'github', news: 'news' });
  });

  test('new feed items are named by where they came from', () => {
    expect(feedAlert([])).toBeNull();
    expect(feedAlert(['slack'])).toEqual({ text: SAYS.slack, view: 'slack' });
    expect(feedAlert(['clickup_mention'])).toEqual({ text: SAYS.clickup, view: 'clickup' });
    expect(feedAlert(['clickup_assigned', 'clickup_mention'])).toEqual({ text: SAYS.clickup, view: 'clickup' });
    expect(feedAlert(['clickup_assigned', 'slack'])).toEqual({ text: 'hi! you have new Slack and ClickUp notifications', view: 'slack' });
  });
});

describe('the trending reminder', () => {
  test('fires at 10:00 and again at 11:00, once each', () => {
    expect(reminderDue(at(9, 59, 59), null, SLOTS, GRACE)).toBeNull();
    const ten = reminderDue(at(10, 0, 2), null, SLOTS, GRACE);
    expect(ten).toBe('2026-12-24@600');
    expect(reminderDue(at(10, 0, 20), ten, SLOTS, GRACE)).toBeNull();
    expect(reminderDue(at(10, 45), ten, SLOTS, GRACE)).toBeNull();
    const eleven = reminderDue(at(11, 0, 1), ten, SLOTS, GRACE);
    expect(eleven).toBe('2026-12-24@660');
    expect(reminderDue(at(11, 5), eleven, SLOTS, GRACE)).toBeNull();
  });

  test('fires again the next day', () => {
    expect(reminderDue(at(10, 0, 5, 25), '2026-12-24@660', SLOTS, GRACE)).toBe('2026-12-25@600');
  });

  test('a Mac that wakes late still gets it within the grace time, but not after', () => {
    expect(reminderDue(at(10, 20), null, SLOTS, GRACE)).toBe('2026-12-24@600');
    expect(reminderDue(at(10, 31), null, SLOTS, GRACE)).toBeNull();
    expect(reminderDue(at(15, 0), null, SLOTS, GRACE)).toBeNull();
  });

  test('reads clock times', () => {
    expect(parseSlots('10:00, 11:00')).toEqual([600, 660]);
    expect(parseSlots('9:05,junk,25:00,23:59')).toEqual([545, 1439]);
    expect(parseSlots('')).toEqual([]);
  });
});
