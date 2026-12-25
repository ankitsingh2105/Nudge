/**
 * One feed row, terminal style: "› name" with a green timestamp, a context
 * line, a preview, and [r]/[o] keyboard-style actions. Reply expands into a
 * mono prompt box. The reply is driven by the pure replyReducer so a send can't
 * double-post and a failure keeps the text.
 */
import { useReducer, useState } from 'react';
import type { Notification } from '../../shared/types';
import { initialReplyState, replyReducer } from './reply-reducer';
import { timeAgo } from './time';

const OPEN_LABEL: Record<Notification['source'], string> = {
  slack: 'open',
  clickup_mention: 'open',
  clickup_assigned: 'open in clickup',
};

/** Turn a Slack channel off: its messages disappear from the feed and stop ringing. */
async function muteChannel(item: Notification): Promise<void> {
  if (item.reply.kind !== 'slack') return;
  const id = item.reply.channel;
  const current = (await window.pulse.settings.get()).mutedSlackChannels ?? [];
  if (current.some((c) => c.id === id)) return;
  await window.pulse.settings.set({ mutedSlackChannels: [...current, { id, name: item.title.replace(/^#/, '') }] });
}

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
    <article className={`pulse-item pulse-item--${item.source}`}>
      <div className="pulse-item__row">
        <span className="pulse-item__who">{name}</span>
        <span className="pulse-item__when">{timeAgo(item.tsMs)}</span>
      </div>

      {context && <div className={`pulse-item__ctx ${isAssigned ? 'pulse-item__ctx--status' : ''}`}>{context}</div>}
      {showPreview && <p className="pulse-item__preview">{item.preview}</p>}

      <div className="pulse-item__acts">
        <button type="button" className="pulse-ilnk" onClick={() => setOpen((v) => !v)}>
          <span className="pulse-key">[r]</span> reply
        </button>
        {item.reply.kind === 'slack' && item.title.startsWith('#') && (
          <button
            type="button"
            className="pulse-ilnk"
            title={`stop showing and ringing for messages in ${item.title}`}
            onClick={() => void muteChannel(item)}
          >
            <span className="pulse-key">[m]</span> mute {item.title}
          </button>
        )}
        {item.openUrl && (
          <button type="button" className="pulse-ilnk" onClick={() => window.open(item.openUrl, '_blank')}>
            <span className="pulse-key">[o]</span> {OPEN_LABEL[item.source]}
          </button>
        )}
      </div>

      {open && (
        <div className="pulse-reply">
          <div className="pulse-reply__prompt">
            <textarea
              className="pulse-reply__box"
              placeholder="reply…"
              value={reply.text}
              disabled={reply.status === 'sending'}
              autoFocus
              onChange={(e) => dispatch({ type: 'edit', text: e.target.value })}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void send();
                if (e.key === 'Escape') setOpen(false);
              }}
            />
          </div>
          <div className="pulse-reply__row">
            {reply.status === 'error' && <span className="pulse-reply__error">{reply.error}</span>}
            {reply.status === 'sent' && <span className="pulse-reply__sent">sent ✓</span>}
            <button type="button" className="pulse-reply__cancel" onClick={() => setOpen(false)}>
              esc
            </button>
            <button
              type="button"
              className="pulse-reply__send"
              disabled={reply.status === 'sending' || reply.text.trim() === ''}
              onClick={() => void send()}
            >
              {reply.status === 'sending' ? 'sending…' : '⏎ send'}
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
