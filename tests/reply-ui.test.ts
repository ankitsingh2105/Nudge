import { describe, expect, test } from 'vitest';
import { replyReducer, initialReplyState } from '../src/renderer/panel/reply-reducer';

describe('replyReducer', () => {
  test('submit moves to sending and keeps the text', () => {
    const s = replyReducer({ ...initialReplyState, text: 'hello' }, { type: 'submit' });
    expect(s).toEqual({ status: 'sending', text: 'hello' });
  });

  test('a second submit while sending is ignored (no double-post)', () => {
    const sending = replyReducer({ ...initialReplyState, text: 'hello' }, { type: 'submit' });
    const again = replyReducer(sending, { type: 'submit' });
    expect(again).toBe(sending);
  });

  test('resolved clears the box and marks sent', () => {
    const sending = replyReducer({ ...initialReplyState, text: 'hello' }, { type: 'submit' });
    expect(replyReducer(sending, { type: 'resolved' })).toEqual({ status: 'sent', text: '' });
  });

  test('rejected preserves the text and surfaces the error', () => {
    const sending = replyReducer({ ...initialReplyState, text: 'hello' }, { type: 'submit' });
    expect(replyReducer(sending, { type: 'rejected', error: 'boom' })).toEqual({
      status: 'error',
      text: 'hello',
      error: 'boom',
    });
  });

  test('editing after an error clears the error', () => {
    const errored = { status: 'error' as const, text: 'hello', error: 'boom' };
    expect(replyReducer(errored, { type: 'edit', text: 'hey' })).toEqual({ status: 'idle', text: 'hey' });
  });
});
