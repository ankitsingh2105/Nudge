/**
 * One feed row (compact): avatar, name, time, a context chip, a preview, and a
 * collapsed reply that expands on demand. The reply is driven by the pure
 * replyReducer so a send can't double-post and a failure keeps the text.
 */
import { useReducer, useState } from 'react';
import type { Notification } from '../../shared/types';
import { initialReplyState, replyReducer } from './reply-reducer';
import { timeAgo } from './time';

const AV = [
  'linear-gradient(135deg,#f472b6,#db2777)',
  'linear-gradient(135deg,#60a5fa,#2563eb)',
  'linear-gradient(135deg,#a78bfa,#7c3aed)',
  'linear-gradient(135deg,#34d399,#059669)',
  'linear-gradient(135deg,#fbbf24,#d97706)',
  'linear-gradient(135deg,#f87171,#dc2626)',
];
function initials(s: string): string {
  const w = s.trim().split(/\s+/);
  return ((w[0]?.[0] ?? '') + (w[1]?.[0] ?? w[0]?.[1] ?? '')).toUpperCase() || '•';
}
function avColor(s: string): string {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AV[h % AV.length];
}

const OPEN_LABEL: Record<Notification['source'], string> = {
  slack: 'Open',
  clickup_mention: 'Open',
  clickup_assigned: 'Open in ClickUp',
};

export function NotifItem({ item }: { item: Notification }) {
  const [reply, dispatch] = useReducer(replyReducer, initialReplyState);
  const [open, setOpen] = useState(false);

  const isAssigned = item.source === 'clickup_assigned';
  const name = isAssigned ? item.title : item.author;
  const context = isAssigned ? item.preview : item.title;
  const showPreview = !isAssigned && item.preview !== '';

  async function send() {
    if (reply.status === 'sending' || reply.text.trim() === '') return;
    dispatch({ type: 'submit' });
    const result = await window.pulse.reply(item.reply, reply.text);
    if (result.ok) dispatch({ type: 'resolved' });
    else dispatch({ type: 'rejected', error: result.error });
  }

  return (
    <article className="pulse-item">
      <div className="pulse-item__row">
        <span className="pulse-av" style={{ background: avColor(name) }}>
          {initials(name)}
        </span>
        <span className="pulse-item__who">{name}</span>
        <span className="pulse-item__when">{timeAgo(item.tsMs)}</span>
      </div>

      {context && <span className={`pulse-chip ${isAssigned ? 'pulse-chip--status' : ''}`}>{context}</span>}
      {showPreview && <p className="pulse-item__preview">{item.preview}</p>}

      <div className="pulse-item__acts">
        <button type="button" className="pulse-ilnk" onClick={() => setOpen((v) => !v)}>
          ↩ Reply
        </button>
        {item.openUrl && (
          <button type="button" className="pulse-ilnk pulse-ilnk--mut" onClick={() => window.open(item.openUrl, '_blank')}>
            ↗ {OPEN_LABEL[item.source]}
          </button>
        )}
      </div>

      {open && (
        <div className="pulse-reply">
          <textarea
            className="pulse-reply__box"
            placeholder="Reply…"
            value={reply.text}
            disabled={reply.status === 'sending'}
            autoFocus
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
      )}
    </article>
  );
}
