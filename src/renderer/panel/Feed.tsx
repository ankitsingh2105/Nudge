/**
 * The feed: three labelled sections — Slack, ClickUp mentions, ClickUp assigned
 * — each newest-first, each with its own empty state.
 */
import type { Notification, NotifSource } from '../../shared/types';
import { NotifItem } from './NotifItem';
import { EmptyState } from './EmptyState';

const SECTIONS: { source: NotifSource; label: string; empty: string }[] = [
  { source: 'slack', label: 'Slack', empty: 'No mentions or DMs.' },
  { source: 'clickup_mention', label: 'ClickUp mentions', empty: 'No mentions.' },
  { source: 'clickup_assigned', label: 'ClickUp assigned', empty: 'Nothing assigned to you right now.' },
];

export function Feed({ items }: { items: Notification[] }) {
  return (
    <div className="pulse-feed">
      {SECTIONS.map(({ source, label, empty }) => {
        const rows = items.filter((n) => n.source === source);
        return (
          <section key={source} className="pulse-section">
            <h3 className="pulse-section__title">
              <span className={`pulse-section__ic pulse-section__ic--${source === 'slack' ? 'slack' : 'clickup'}`}>
                {source === 'slack' ? '#' : '✓'}
              </span>
              {label}
              {rows.length > 0 && <span className="pulse-section__count">{rows.length}</span>}
            </h3>
            {rows.length === 0 ? (
              <EmptyState message={empty} />
            ) : (
              rows.map((item) => <NotifItem key={item.id} item={item} />)
            )}
          </section>
        );
      })}
    </div>
  );
}
