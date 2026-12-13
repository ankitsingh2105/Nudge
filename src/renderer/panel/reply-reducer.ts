/**
 * The reply box state machine, pure so it can be unit tested. It enforces the
 * two rules that matter: a reply in flight ignores a second submit (no
 * double-post), and a failed reply keeps the typed text and shows the error
 * (no silent drop).
 */
export type ReplyStatus = 'idle' | 'sending' | 'sent' | 'error';

export interface ReplyState {
  status: ReplyStatus;
  text: string;
  error?: string;
}

export const initialReplyState: ReplyState = { status: 'idle', text: '' };

export type ReplyAction =
  | { type: 'edit'; text: string }
  | { type: 'submit' }
  | { type: 'resolved' }
  | { type: 'rejected'; error: string };

export function replyReducer(state: ReplyState, action: ReplyAction): ReplyState {
  switch (action.type) {
    case 'edit':
      // Typing clears a prior error; it never interrupts a send.
      if (state.status === 'sending') return { ...state, text: action.text };
      return { status: 'idle', text: action.text };
    case 'submit':
      if (state.status === 'sending') return state; // in flight — ignore
      return { status: 'sending', text: state.text };
    case 'resolved':
      return { status: 'sent', text: '' };
    case 'rejected':
      return { status: 'error', text: state.text, error: action.error };
  }
}
