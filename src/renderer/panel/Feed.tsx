/**
 * The feed for one tab. The Slack tab passes a single source and renders a flat
 * list (no section label); the ClickUp tab passes both ClickUp sources and gets
 * a labelled "// mentions" / "// assigned" split.
 *
 * Every section leads with that source's STATUS. An empty list on its own is
 * ambiguous — "nobody wrote to you" and "this was never connected" look the
 * same — so "— nothing —" is only ever shown for a source that is actually
 * connected and working. Anything else says what is wrong and offers the fix.
 */
import type { AppStatus, Notification, NotifSource, SourceStatus } from '../../shared/types';
import { RECENT_WINDOW_DAYS } from '../../shared/config';
import { NotifItem } from './NotifItem';
import { EmptyState } from './EmptyState';

const SECTION: Record<NotifSource, { label: string; empty: string; status: keyof AppStatus }> = {
  slack: { label: 'messages', empty: `no mentions or DMs in the last ${RECENT_WINDOW_DAYS} days`, status: 'slack' },
  clickup_mention: { label: 'mentions', empty: `no mentions in the last ${RECENT_WINDOW_DAYS} days`, status: 'clickupMentions' },
  clickup_assigned: { label: 'assigned', empty: 'no open tasks assigned to you', status: 'clickupAssigned' },
};

function StatusLine({ status, onConnect }: { status: SourceStatus; onConnect: () => void }) {
  if (status.state === 'ok') return <div className="pulse-status pulse-status--ok">{status.detail}</div>;
  if (status.state === 'pending') return <div className="pulse-status pulse-status--pending">{status.detail}</div>;
  return (
    <div className={`pulse-status pulse-status--${status.state}`}>
      <span>{status.detail}</span>
      <button type="button" className="pulse-status__fix" onClick={onConnect}>
        {status.state === 'off' ? 'connect' : 'fix'}
      </button>
    </div>
  );
}

export function Feed({
  items,
  sources,
  status,
  onConnect,
}: {
  items: Notification[];
  sources: NotifSource[];
  status: AppStatus | null;
  onConnect: () => void;
}) {
  const labelled = sources.length > 1;
  return (
    <div className="pulse-feed">
      {sources.map((source) => {
        const { label, empty, status: key } = SECTION[source];
        const rows = items.filter((n) => n.source === source);
        const state = status?.[key] ?? null;
        return (
          <section key={source} className="pulse-section">
            {labelled && <h3 className="pulse-section__title">{label}</h3>}
            {state && <StatusLine status={state} onConnect={onConnect} />}
            {rows.map((item) => (
              <NotifItem key={item.id} item={item} />
            ))}
            {rows.length === 0 && state?.state === 'ok' && <EmptyState message={empty} />}
          </section>
        );
      })}
    </div>
  );
}
