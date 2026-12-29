/**
 * Artifacts: the user's own list of links — a title and an address each — kept
 * on this Mac and opened with one click (claude.ai pages in the Claude app,
 * the rest in the browser). Nothing is fetched.
 */
import { useEffect, useState } from 'react';
import type { Artifact } from '../../shared/types';
import { linkHost } from '../../shared/artifact-core';

export function ArtifactsView() {
  const [items, setItems] = useState<Artifact[] | null>(null);
  const [title, setTitle] = useState('');
  const [link, setLink] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** The saved link whose row is showing the edit form, with its draft values. */
  const [editing, setEditing] = useState<{ id: string; title: string; link: string; error: string | null } | null>(null);

  useEffect(() => {
    void window.pulse.artifacts.list().then(setItems);
  }, []);

  async function add() {
    if (link.trim() === '') return;
    const result = await window.pulse.artifacts.add(title, link);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setItems(result.artifacts);
    setTitle('');
    setLink('');
    setError(null);
  }

  async function saveEdit() {
    if (editing === null) return;
    const result = await window.pulse.artifacts.edit(editing.id, editing.title, editing.link);
    if (!result.ok) {
      setEditing({ ...editing, error: result.error });
      return;
    }
    setItems(result.artifacts);
    setEditing(null);
  }

  const onEnter = (fn: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') fn();
  };

  if (items === null) return <div className="pulse-arts" />;

  return (
    <div className="pulse-arts">
      <h3 className="pulse-section__title">my artifacts</h3>

      <div className="pulse-art-add">
        <input
          className="pulse-art-add__in"
          placeholder="Title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={onEnter(() => void add())}
        />
        <input
          className="pulse-art-add__in"
          placeholder="Link — https://…"
          value={link}
          onChange={(e) => {
            setLink(e.target.value);
            setError(null);
          }}
          onKeyDown={onEnter(() => void add())}
        />
        <div className="pulse-art-add__row">
          <span className="pulse-art-add__err">{error ?? ''}</span>
          <button type="button" className="pulse-task-add__btn" disabled={link.trim() === ''} onClick={() => void add()}>
            add
          </button>
        </div>
      </div>

      {items.length === 0 && <p className="pulse-empty">— nothing saved yet —</p>}

      {items.map((item) =>
        editing !== null && editing.id === item.id ? (
          <article key={item.id} className="pulse-art">
            <div className="pulse-art-add pulse-art-add--inline">
              <input
                className="pulse-art-add__in"
                placeholder="Title"
                value={editing.title}
                autoFocus
                onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                onKeyDown={onEnter(() => void saveEdit())}
              />
              <input
                className="pulse-art-add__in"
                placeholder="Link — https://…"
                value={editing.link}
                onChange={(e) => setEditing({ ...editing, link: e.target.value, error: null })}
                onKeyDown={onEnter(() => void saveEdit())}
              />
              <div className="pulse-art-add__row">
                <span className="pulse-art-add__err">{editing.error ?? ''}</span>
                <button type="button" className="pulse-task__ext" onClick={() => setEditing(null)}>
                  cancel
                </button>
                <button type="button" className="pulse-task__done" disabled={editing.link.trim() === ''} onClick={() => void saveEdit()}>
                  save
                </button>
              </div>
            </div>
          </article>
        ) : (
          <article key={item.id} className="pulse-art">
            <div className="pulse-repo__head">
              <button
                type="button"
                className="pulse-repo__name pulse-art__title"
                title={item.url}
                onClick={() => void window.pulse.app.openExternal(item.url)}
              >
                {item.title}
              </button>
              <button
                type="button"
                className="pulse-task__edit"
                onClick={() => setEditing({ id: item.id, title: item.title, link: item.url, error: null })}
              >
                edit
              </button>
              <button
                type="button"
                className="pulse-task__del"
                aria-label={`Delete ${item.title}`}
                onClick={() => void window.pulse.artifacts.delete(item.id).then(setItems)}
              >
                ×
              </button>
            </div>
            <div className="pulse-art__meta">{linkHost(item.url)} ↗</div>
          </article>
        ),
      )}
    </div>
  );
}
