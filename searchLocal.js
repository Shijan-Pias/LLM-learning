import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { Chunk } from './models/Chunk.js';
import { embedTexts, cosine } from './embed.js';

const question = process.argv.slice(2).join(' ');
if (!question) {
  console.log('Usage: node searchLocal.js "your question"');
  process.exit(1);
}

await connectDB();

const [q] = await embedTexts([question], 'query');
const all = await Chunk.find({}).lean();

const ranked = all
  .map((c) => ({ score: cosine(q, c.embedding), index: c.chunkIndex, text: c.text }))
  .sort((a, b) => b.score - a.score)
  .slice(0, 3);

console.log('\nQuestion:', question);
for (const r of ranked) {
  console.log(r.score.toFixed(3), `#${r.index}`, r.text.slice(0, 90).replace(/\n/g, ' '));
}

await mongoose.disconnect();