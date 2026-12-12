import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { prepareAgentTurn, extractCitations } from './rag.js';
import { streamWithTools } from './toolStream.js';

const question = process.argv.slice(2).join(' ');
if (!question) {
  console.log('Usage: node agentTest.js "your question"');
  process.exit(1);
}

await connectDB();

const prep = await prepareAgentTurn(question, []);
console.log('Question:', question);
console.log('Context chunks পাওয়া গেছে:', prep.chunks.length);

let full = '';
let toolCount = 0;
process.stdout.write('\nAnswer: ');

for await (const ev of streamWithTools({ system: prep.system, messages: prep.messages })) {
  if (ev.type === 'delta') {
    full += ev.text;
    process.stdout.write(ev.text);
  } else if (ev.type === 'tool') {
    toolCount++;
    process.stdout.write(`\n[tool চালানো হলো: ${ev.name}, ok=${ev.ok}, round=${ev.round}]\nAnswer: `);
  }
}

console.log('\n\nTool কল:', toolCount);
console.log('Cited:', extractCitations(full, prep.chunks.length));

await mongoose.disconnect();