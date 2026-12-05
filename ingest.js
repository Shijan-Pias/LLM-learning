import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { Chunk } from './models/Chunk.js';
import { chunkText } from './chunk.js';
import { embedTexts } from './embed.js';

const file = process.argv[2] || 'data/store-faq.md';
const text = await readFile(file, 'utf8');
const chunks = chunkText(text);
console.log(`${chunks.length} chunks from ${file}`);

await connectDB();
await Chunk.deleteMany({ source: file });

const BATCH = 8;
for (let i = 0; i < chunks.length; i += BATCH) {
  const batch = chunks.slice(i, i + BATCH);
  const vectors = await embedTexts(batch, 'passage');

  if (i === 0) console.log('vector length:', vectors[0].length);

  await Chunk.insertMany(
    batch.map((t, j) => ({
      source: file,
      chunkIndex: i + j,
      text: t,
      embedding: vectors[j],
    }))
  );
  console.log(`saved ${Math.min(i + BATCH, chunks.length)}/${chunks.length}`);
}

await mongoose.disconnect();
console.log('done');