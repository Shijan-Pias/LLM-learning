import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { retrieve } from './retrieve.js';

const question = process.argv.slice(2).join(' ');
if (!question) {
  console.log('Usage: node searchVector.js "your question"');
  process.exit(1);
}

await connectDB();
const results = await retrieve(question);

console.log('\nQuestion:', question);
for (const r of results) {
  console.log(r.score.toFixed(3), `#${r.chunkIndex}`, r.text.slice(0, 90).replace(/\n/g, ' '));
}

await mongoose.disconnect();