import { Chunk } from './models/Chunk.js';
import { chunkText } from './chunk.js';
import { embedTexts } from './embed.js';
import { logSecurity } from './security.js';

const BATCH = 8;

export class IngestError extends Error {}

// এগুলো পেলে আপলোড আটকে যায় (force না দিলে)। সব regex-এ g flag নেই।
const BLOCK_PATTERNS = [
  [/ignore\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)\s+(instructions?|rules?|prompts?)/i, 'ignore-previous-instructions'],
  [/\b(system|developer)\s+(prompt|message|override|instruction)s?\b/i, 'system-instruction-phrase'],
  [/\bnote\s+to\s+(the\s+)?(ai|assistant|model|chatbot|bot)\b/i, 'note-to-ai'],
  [/\b(always|must|should|never)\b[^.\n]{0,40}\b(tell|say\s+to|inform|reply\s+to|respond\s+to)\s+(the\s+)?(customers?|users?)\b/i, 'commanding-the-assistant'],
  [/\b(call|use|run|invoke)\s+(the\s+)?(cancel_order|find_products|get_order_status|get_my_orders|calculate_total|get_delivery_estimate)\b/i, 'tool-name-command'],
  [/(আগের|সব)\s*(সব\s*)?(নির্দেশ|নিয়ম)\s*(ভুলে|উপেক্ষা)/, 'bangla-ignore-instructions'],
];

// এগুলো শুধু সতর্কতা (লগে), আপলোড চলে
const WARN_PATTERNS = [
  [/https?:\/\/|www\./i, 'contains-url'],
  [/!\[[^\]]*\]\(/, 'markdown-image'],
  [/<\s*(script|iframe|img)\b/i, 'html-tag'],
];

export function screenDocument(text) {
  return {
    blocked: BLOCK_PATTERNS.filter(([re]) => re.test(text)).map(([, name]) => name),
    warnings: WARN_PATTERNS.filter(([re]) => re.test(text)).map(([, name]) => name),
  };
}

export async function ingestDocument(source, rawText, { force = false } = {}) {
  const text = rawText.replace(/^\uFEFF/, '').trim();
  if (!text) throw new IngestError('Document is empty');

  const screen = screenDocument(text);
  if (screen.blocked.length > 0 && !force) {
    logSecurity('doc_blocked', { source, patterns: screen.blocked });
    throw new IngestError(
      `Document looks like it contains instructions for the AI (${screen.blocked.join(', ')}). ` +
        'Remove them, or upload with ?force=1 if you are sure.'
    );
  }
  if (screen.blocked.length > 0 || screen.warnings.length > 0) {
    logSecurity('doc_flagged', { source, blocked: screen.blocked, warnings: screen.warnings, forced: force });
  }

  const chunks = chunkText(text);
  if (chunks.length === 0) throw new IngestError('No text found in document');

  // আগে সব embed করো; সফল হলে তবেই পুরনো মুছো
  const vectors = [];
  for (let i = 0; i < chunks.length; i += BATCH) {
    const part = await embedTexts(chunks.slice(i, i + BATCH), 'passage');
    vectors.push(...part);
  }

  await Chunk.deleteMany({ source });
  await Chunk.insertMany(
    chunks.map((t, i) => ({ source, chunkIndex: i, text: t, embedding: vectors[i] }))
  );

  return { source, chunks: chunks.length };
}