/**
 * Settings → "ai answers": pick a provider, paste your own API key. The key is
 * write-only here — the panel is told only whether one is saved.
 */
import { useEffect, useState } from 'react';
import { AI_PROVIDERS, defaultModel, type AiProvider, type AiStatus } from '../../shared/answer-core';

export function AiSettings() {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [key, setKey] = useState('');
  const [model, setModel] = useState('');

  useEffect(() => {
    void window.pulse.ai.status().then((s) => {
      setStatus(s);
      setModel(s.model);
    });
  }, []);
  if (status === null) return null;

  const apply = (input: Parameters<typeof window.pulse.ai.set>[0]) =>
    void window.pulse.ai.set(input).then((s) => {
      setStatus(s);
      setModel(s.model);
      // Keep a pasted, not-yet-saved key unless this save was about the key.
      if (input.key !== undefined || input.clearKey === true) setKey('');
    });
  const provider = AI_PROVIDERS.find((p) => p.id === status.provider) ?? AI_PROVIDERS[0];

  return (
    <>
      <div className="pulse-settings__group">ai answers in search</div>
      <div className="pulse-set-row">
        <span className="pulse-muted">
          {status.hasKey
            ? `on — each search sends your question and its top matches to ${provider.label}`
            : 'off — add your own API key to get a written answer above search results'}
        </span>
      </div>
      <div className="pulse-set-row">
        <span>provider</span>
        <select
          className="pulse-ai__input"
          value={status.provider}
          onChange={(e) => {
            const p = e.target.value as AiProvider;
            apply({ provider: p, model: defaultModel(p) });
          }}
        >
          {AI_PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
      <div className="pulse-set-row">
        <span>model</span>
        <input
          className="pulse-ai__input"
          value={model}
          spellCheck={false}
          onChange={(e) => setModel(e.target.value)}
          onBlur={() => model.trim() !== status.model && apply({ model: model.trim() || defaultModel(status.provider) })}
        />
      </div>
      <div className="pulse-set-row">
        <span>api key</span>
        <input
          className="pulse-ai__input"
          type="password"
          autoComplete="off"
          placeholder={status.hasKey ? 'saved — paste to replace' : provider.keyHint}
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
      </div>
      <div className="pulse-set-row">
        <span />
        <span>
          {key.trim() !== '' && (
            <button type="button" className="pulse-ilnk" onClick={() => apply({ key })}>
              save key
            </button>
          )}
          {status.hasKey && (
            <button type="button" className="pulse-ilnk" onClick={() => apply({ clearKey: true })}>
              remove key
            </button>
          )}
        </span>
      </div>
    </>
  );
}
