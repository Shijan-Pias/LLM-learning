import { Chunk } from './models/Chunk.js';
import { embedTexts } from './embed.js';

const INDEX_NAME = 'chunk_vector_index';

export async function retrieve(
  question,
  { limit = 3, numCandidates = 50, source, minScore = 0 } = {}
) {
  const clean = typeof question === 'string' ? question.trim() : '';
  if (!clean) return [];

  const [queryVector] = await embedTexts([clean], 'query');

  const stage = {
    index: INDEX_NAME,
    path: 'embedding',
    queryVector,
    numCandidates: Math.max(numCandidates, limit),
    limit,
  };
  if (source) {
    stage.filter = { source: { $eq: source } };
  }

  const results = await Chunk.aggregate([
    { $vectorSearch: stage },
    {
      $project: {
        _id: 0,
        source: 1,
        chunkIndex: 1,
        text: 1,
        score: { $meta: 'vectorSearchScore' },
      },
    },
  ]);

  return results.filter((r) => r.score >= minScore);
}