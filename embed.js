import { pipeline, env } from '@huggingface/transformers';

env.cacheDir = process.env.MODEL_CACHE_DIR || './.model-cache';

const MODEL = 'Xenova/multilingual-e5-small';
let extractorPromise;

function getExtractor() {
  if (!extractorPromise) {
    extractorPromise = pipeline('feature-extraction', MODEL);
  }
  return extractorPromise;
}

// kind: 'passage' (ডকুমেন্টের অংশ) বা 'query' (ব্যবহারকারীর প্রশ্ন)
export async function embedTexts(texts, kind = 'passage') {
  const extractor = await getExtractor();
  const prefixed = texts.map((t) => `${kind}: ${t}`);
  const output = await extractor(prefixed, { pooling: 'mean', normalize: true });
  return output.tolist();
}

// vector আগে থেকেই normalize করা, তাই cosine = dot product
export function cosine(a, b) {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}