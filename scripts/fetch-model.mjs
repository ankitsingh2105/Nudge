// Fetches the MiniLM sentence-embedding model used by smart search (~23 MB,
// Apache-2.0, from huggingface.co) into models/. Skips files already present.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const MODEL = 'Xenova/all-MiniLM-L6-v2';
const FILES = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json', 'onnx/model_quantized.onnx'];

for (const f of FILES) {
  const to = join('models', MODEL, f);
  if (existsSync(to)) continue;
  const res = await fetch(`https://huggingface.co/${MODEL}/resolve/main/${f}`);
  if (!res.ok) throw new Error(`could not fetch ${f}: HTTP ${res.status}`);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, Buffer.from(await res.arrayBuffer()));
  console.log(`fetched ${f}`);
}
