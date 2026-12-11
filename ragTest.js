import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { answerWithRag } from './rag.js';

const question = process.argv.slice(2).join(' ');
if (!question) {
  console.log('Usage: node ragTest.js "your question"');
  process.exit(1);
}

await connectDB();

const { answer, chunks } = await answerWithRag(question);

console.log('\nQuestion:', question);
console.log('\nContext used:');
chunks.forEach((c, i) => {
  console.log(`[${i + 1}] (${c.score.toFixed(3)}) ${c.text.slice(0, 80).replace(/\n/g, ' ')}`);
});
console.log('\nAnswer:', answer);

await mongoose.disconnect();