/**
 * AI answers for smart search. Off until the user picks a provider and pastes
 * their own API key in settings. When on, a search sends the question and the
 * top matched messages to that provider and shows a short written answer.
 *
 * The key is stored like the Slack token: encrypted with safeStorage
 * (Keychain), in its own file, and never sent to the renderer.
 */
import { safeStorage } from 'electron';
import Anthropic from '@anthropic-ai/sdk';
import { JsonStore } from './store';
import { log } from './log';
import {
  ANSWER_SYSTEM,
  buildAnswerPrompt,
  defaultModel,
  type AiProvider,
  type AiStatus,
  type AnswerResult,
} from '../shared/answer-core';
import type { SearchHit } from '../shared/history-core';

interface Persisted extends Record<string, unknown> {
  provider?: AiProvider;
  model?: string;
  /** Per provider: base64 of the safeStorage-encrypted key. Switching provider keeps each one. */
  keys?: Partial<Record<AiProvider, string>>;
}

let store: JsonStore<Persisted> | null = null;
const getStore = () => (store ??= new JsonStore<Persisted>('nudge-ai'));

const PROVIDERS: AiProvider[] = ['anthropic', 'gemini', 'openai'];
const currentProvider = (): AiProvider => getStore().get('provider') ?? 'anthropic';

function loadKey(): string {
  const raw = getStore().get('keys')?.[currentProvider()];
  if (!raw) return '';
  try {
    return safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(Buffer.from(raw, 'base64'))
      : Buffer.from(raw, 'base64').toString('utf8');
  } catch {
    return '';
  }
}

export function aiStatus(): AiStatus {
  const provider = currentProvider();
  return { provider, model: getStore().get('model') || defaultModel(provider), hasKey: loadKey() !== '' };
}

/** Save the provider and model; a non-empty key replaces that provider's key, `clearKey` removes it. */
export function setAi(input: { provider?: AiProvider; model?: string; key?: string; clearKey?: boolean }): AiStatus {
  const s = getStore();
  const before = currentProvider();
  // Read and check everything first, write after, so a bad value changes nothing.
  const provider = input.provider !== undefined && PROVIDERS.includes(input.provider) ? input.provider : before;
  const model = typeof input.model === 'string' ? input.model.trim().slice(0, 100) : undefined;
  const key = typeof input.key === 'string' ? input.key.trim().slice(0, 500) : '';
  s.set('provider', provider);
  // A model name belongs to one provider: a switch without one falls back to the new default.
  if (model !== undefined) s.set('model', model);
  else if (provider !== before) s.set('model', '');
  const keys = { ...(s.get('keys') ?? {}) };
  if (input.clearKey === true) delete keys[provider];
  if (key !== '') {
    keys[provider] = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(key).toString('base64')
      : Buffer.from(key, 'utf8').toString('base64');
  }
  s.set('keys', keys);
  return aiStatus();
}

const MAX_OUTPUT = 4000; // the model's own thinking counts against this, before a 1–3 sentence answer
const MAX_OUTPUT_UNLIMITED_THINKING = 12_000; // when a model would not accept the low-effort setting
const TIMEOUT_MS = 45_000;
const CUT_SHORT = ' … (answer cut short)';

/** What one call asks for: the instructions, and how much room the answer (thinking included) gets. */
interface Ask {
  system: string;
  user: string;
  maxOutput: number;
  /** Output room when the model would not accept the low-effort setting and thinks without a cap. */
  maxOutputUnlimited: number;
}

/** The model stopped without an answer for a reason the caller words for its own screen. */
class NoAnswer extends Error {
  constructor(readonly why: 'refusal' | 'no-room') {
    super(why === 'refusal' ? 'the model declined to answer' : 'the model ran out of room before answering');
  }
}

async function askAnthropic(key: string, model: string, ask: Ask): Promise<string> {
  const client = new Anthropic({ apiKey: key, timeout: TIMEOUT_MS, maxRetries: 1 });
  const base = { model, system: ask.system, messages: [{ role: 'user' as const, content: ask.user }] };
  let response;
  try {
    response = await client.beta.messages.create({
      ...base,
      max_tokens: ask.maxOutput,
      output_config: { effort: 'low' },
      // If the model declines, the API re-runs the request on a fallback model in the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
  } catch (err) {
    // An older Claude model typed into settings may not accept effort or fallbacks: ask plainly.
    if (!(err instanceof Anthropic.BadRequestError)) throw err;
    response = await client.messages.create({ ...base, max_tokens: ask.maxOutputUnlimited });
  }
  if (response.stop_reason === 'refusal') throw new NoAnswer('refusal');
  // After a fallback, only the text that follows the last switch is the answer.
  let text = '';
  for (const block of response.content) {
    if ((block.type as string) === 'fallback') text = '';
    else if (block.type === 'text') text += block.text;
  }
  if (response.stop_reason === 'max_tokens') {
    if (text.trim() === '') throw new NoAnswer('no-room');
    text += CUT_SHORT;
  }
  return text;
}

class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function postJson(url: string, headers: Record<string, string>, body: unknown, timeoutMs = TIMEOUT_MS): Promise<unknown> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!res.ok) throw new HttpError(data.error?.message ?? `HTTP ${res.status}`, res.status);
  return data;
}

/**
 * Current Gemini and OpenAI models think before answering, and that thinking
 * counts against the output cap, so both are asked for low effort. A model
 * that does not know the setting answers 400: retry once without it, so an
 * older model typed into settings still works.
 */
async function withLowEffort<T>(call: (lowEffort: boolean) => Promise<T>): Promise<T> {
  try {
    return await call(true);
  } catch (err) {
    // Only when the 400 is about that setting — a bad key or bad model must not be sent twice.
    if (err instanceof HttpError && err.status === 400 && /think|reason|effort/i.test(err.message)) return call(false);
    throw err;
  }
}

interface GeminiResponse {
  candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  promptFeedback?: { blockReason?: string };
}

/**
 * Gemini's larger models are often overloaded (HTTP 503) or hang until the
 * timeout. When that happens, ask the light default model instead of failing.
 */
async function askGemini(key: string, model: string, ask: Ask): Promise<string> {
  const light = defaultModel('gemini');
  try {
    return await askGeminiModel(key, model, ask, model === light ? TIMEOUT_MS : 15_000);
  } catch (err) {
    const busy = (err instanceof HttpError && (err.status === 503 || err.status === 500)) || (err instanceof Error && err.name === 'TimeoutError');
    if (!busy || model === light) throw err;
    log('ai', `gemini ${model} is busy — answering with ${light}`);
    return askGeminiModel(key, light, ask, TIMEOUT_MS);
  }
}

async function askGeminiModel(key: string, model: string, ask: Ask, timeoutMs: number): Promise<string> {
  const data = (await withLowEffort((lowEffort) =>
    postJson(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      { 'x-goog-api-key': key },
      {
        systemInstruction: { parts: [{ text: ask.system }] },
        contents: [{ role: 'user', parts: [{ text: ask.user }] }],
        generationConfig: lowEffort
          ? { maxOutputTokens: ask.maxOutput, thinkingConfig: { thinkingLevel: 'LOW' } }
          : { maxOutputTokens: ask.maxOutputUnlimited },
      },
      timeoutMs,
    ),
  )) as GeminiResponse;
  const candidate = data.candidates?.[0];
  const text = (candidate?.content?.parts ?? []).filter((p) => p.thought !== true).map((p) => p.text ?? '').join('');
  if (text.trim() === '') {
    const why = data.promptFeedback?.blockReason ?? candidate?.finishReason;
    throw new Error(why ? `Gemini returned no text (${why})` : 'Gemini returned no text');
  }
  return candidate?.finishReason === 'MAX_TOKENS' ? text + CUT_SHORT : text;
}

interface OpenAiResponse {
  status?: string;
  incomplete_details?: { reason?: string };
  error?: { message?: string } | null;
  output?: { type?: string; content?: { type?: string; text?: string }[] }[];
}

async function askOpenAi(key: string, model: string, ask: Ask): Promise<string> {
  const data = (await withLowEffort((lowEffort) =>
    postJson(
      'https://api.openai.com/v1/responses',
      { authorization: `Bearer ${key}` },
      {
        model,
        instructions: ask.system,
        input: ask.user,
        max_output_tokens: lowEffort ? ask.maxOutput : ask.maxOutputUnlimited,
        store: false, // do not keep the chat text on OpenAI's side
        ...(lowEffort ? { reasoning: { effort: 'low' } } : {}),
      },
    ),
  )) as OpenAiResponse;
  let text = '';
  for (const item of data.output ?? []) {
    if (item.type !== 'message') continue;
    for (const part of item.content ?? []) if (part.type === 'output_text') text += part.text ?? '';
  }
  if (text.trim() === '') {
    const why = data.error?.message ?? data.incomplete_details?.reason ?? data.status;
    throw new Error(why ? `OpenAI returned no text (${why})` : 'OpenAI returned no text');
  }
  return data.status === 'incomplete' ? text + CUT_SHORT : text;
}

/** Never let a provider's error text carry the key into the log or the UI. */
function scrub(message: string, key: string): string {
  return message.split(key).join('[key]').slice(0, 300);
}

export type CompleteResult = { ok: true; text: string } | { ok: false; error: string; why?: 'refusal' | 'no-room' };

/**
 * One request to the provider and model saved in settings, with the shared
 * safeguards: low-effort first, Gemini's busy fallback, refusals reported, and
 * the key scrubbed from every error that is logged or returned. `what` names
 * the job in the log ("answer", "news ranking").
 */
export async function completeText(
  system: string,
  user: string,
  opts: { maxOutput?: number; maxOutputUnlimited?: number; what?: string } = {},
): Promise<CompleteResult> {
  const { provider, model } = aiStatus();
  const key = loadKey();
  if (key === '') return { ok: false, error: 'no API key saved' };
  const ask: Ask = {
    system,
    user,
    maxOutput: opts.maxOutput ?? MAX_OUTPUT,
    maxOutputUnlimited: opts.maxOutputUnlimited ?? MAX_OUTPUT_UNLIMITED_THINKING,
  };
  try {
    const call = provider === 'gemini' ? askGemini : provider === 'openai' ? askOpenAi : askAnthropic;
    const text = (await call(key, model, ask)).trim();
    if (text === '') return { ok: false, error: 'the model returned an empty answer' };
    return { ok: true, text };
  } catch (err) {
    if (err instanceof NoAnswer) return { ok: false, error: err.message, why: err.why };
    const raw = scrub(err instanceof Error ? err.message : String(err), key);
    const status = (err as { status?: number }).status;
    const error =
      status === 401 || status === 403 || /api key not valid|incorrect api key/i.test(raw)
        ? `${provider} rejected the API key — check it in settings`
        : status === 404
          ? `${provider} does not know the model “${model}” — check it in settings`
          : status === 429
            ? `${provider} rate limit or quota reached — try again later`
            : /aborted due to timeout/i.test(raw)
              ? `${provider} took too long to answer — try again, or pick a lighter model in settings`
              : raw;
    log('ai', `${provider} ${opts.what ?? 'request'} failed: ${error === raw ? raw : `${error} (HTTP ${status ?? '?'})`}`);
    return { ok: false, error };
  }
}

export async function answerFromHits(query: string, hits: SearchHit[], newestFirst = false): Promise<AnswerResult> {
  if (loadKey() === '') return { ok: false, error: 'no API key saved' };
  // Nothing matched: say so without sending anything anywhere.
  if (hits.length === 0) return { ok: true, text: 'No messages matched this search.' };
  const result = await completeText(ANSWER_SYSTEM, buildAnswerPrompt(query, hits, newestFirst), { what: 'answer' });
  if (result.ok) return result;
  // The same wording search always showed for these two.
  if (result.why === 'refusal') return { ok: false, error: 'the model declined to answer this search' };
  if (result.why === 'no-room') return { ok: false, error: 'the model ran out of room before answering — try a shorter question' };
  return { ok: false, error: result.error };
}
