/**
 * Sentence embeddings on this Mac: all-MiniLM-L6-v2 (384 numbers per text),
 * run by transformers.js on onnxruntime. The model ships inside the app
 * (models/ → Contents/Resources/models), and remote downloads are switched
 * off, so no text ever leaves the machine.
 */
import { app } from 'electron';
import { join } from 'node:path';

export const EMBED_DIMS = 384;
const MODEL = 'Xenova/all-MiniLM-L6-v2';

type Extractor = (
  texts: string[],
  opts: { pooling: 'mean'; normalize: boolean },
) => Promise<{ data: Float32Array; dims: number[] }>;

let loading: Promise<Extractor> | null = null;

function modelDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'models') : join(app.getAppPath(), 'models');
}

/**
 * transformers.js requires `sharp` (an image library with its own native
 * binaries) as soon as it loads, but Nudge only embeds text. Answer that one
 * require with a stub, so sharp need not ship — it also failed to load from
 * inside the packaged app.
 */
function stubSharp(): void {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Mod = require('node:module') as { _load: (request: string, ...rest: unknown[]) => unknown };
  const original = Mod._load;
  const stub = Object.assign(
    () => {
      throw new Error('images are not supported in Nudge');
    },
    { cache: () => {}, concurrency: () => 0 },
  );
  Mod._load = function (request: string, ...rest: unknown[]) {
    if (request === 'sharp') return stub;
    return original.call(this, request, ...rest);
  };
}

async function load(): Promise<Extractor> {
  stubSharp();
  // require, not import(): the CommonJS build loads sharp through require, which the stub answers.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { pipeline, env } = require('@huggingface/transformers') as typeof import('@huggingface/transformers');
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = `${modelDir()}/`;
  return (await pipeline('feature-extraction', MODEL, { dtype: 'q8' })) as unknown as Extractor;
}

/** One unit-length vector per text, in order. */
export async function embed(texts: string[]): Promise<Float32Array[]> {
  if (texts.length === 0) return [];
  loading ??= load().catch((err) => {
    loading = null; // let the next call try again
    throw err;
  });
  const extractor = await loading;
  const out = await extractor(texts, { pooling: 'mean', normalize: true });
  const d = out.dims[out.dims.length - 1];
  return texts.map((_, i) => out.data.slice(i * d, (i + 1) * d));
}
