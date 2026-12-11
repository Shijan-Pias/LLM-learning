import { Chunk } from './models/Chunk.js';
import { chunkText } from './chunk.js';
import { embedTexts } from './embed.js';

const BATCH = 8;

export class IngestError extends Error {}

export async function ingestDocument(source, rawText) {
  const text = rawText.replace(/^\uFEFF/, '').trim();
  if (!text) throw new IngestError('Document is empty');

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