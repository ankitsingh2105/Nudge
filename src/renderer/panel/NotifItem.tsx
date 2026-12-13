/**
 * One notification row: who, a plain-text preview, relative time, an "Open in
 * Slack/ClickUp" link, and an inline reply box. The reply box is driven by the
 * pure replyReducer so a send cannot double-post and a failure keeps the text.
 */
import { useReducer } from 'react';
import type { Notification } from '../../shared/types';
import { initialReplyState, replyReducer } from './reply-reducer';
import { timeAgo } from './time';

const OPEN_LABEL: Record<Notification['source'], string> = {
  slack: 'Open in Slack',
  clickup_mention: 'Open in ClickUp',
  clickup_assigned: 'Open in ClickUp',
};

export function NotifItem({ item }: { item: Notification }) {
  const [reply, dispatch] = useReducer(replyReducer, initialReplyState);

  async function send() {
    if (reply.status === 'sending' || reply.text.trim() === '') return;
    dispatch({ type: 'submit' });
    const result = await window.pulse.reply(item.reply, reply.text);
    if (result.ok) dispatch({ type: 'resolved' });
    else dispatch({ type: 'rejected', error: result.error });
  }

  return (
    <article className="pulse-item">
      <div className="pulse-item__head">
        <span className="pulse-item__author">{item.author}</span>
        <span className="pulse-item__time">{timeAgo(item.tsMs)}</span>
      </div>
      {item.title && <div className="pulse-item__title">{item.title}</div>}
      <p className="pulse-item__preview">{item.preview}</p>

      <div className="pulse-item__actions">
        {item.openUrl && (
          <button type="button" className="pulse-link" onClick={() => window.open(item.openUrl, '_blank')}>
            {OPEN_LABEL[item.source]}
          </button>
        )}
      </div>

      <div className="pulse-reply">
        <textarea
          className="pulse-reply__box"
          placeholder="Reply…"
          value={reply.text}
          disabled={reply.status === 'sending'}
          onChange={(e) => dispatch({ type: 'edit', text: e.target.value })}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void send();
          }}
        />
        <div className="pulse-reply__row">
          {reply.status === 'error' && <span className="pulse-reply__error">{reply.error}</span>}
          {reply.status === 'sent' && <span className="pulse-reply__sent">Sent ✓</span>}
          <button
            type="button"
            className="pulse-reply__send"
            disabled={reply.status === 'sending' || reply.text.trim() === ''}
            onClick={() => void send()}
          >
            {reply.status === 'sending' ? 'Sending…' : 'Send'}
          </button>
        </div>
      </div>
    </article>
  );
}
