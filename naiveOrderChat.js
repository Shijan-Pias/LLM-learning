import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { chatWithTools } from './toolChat.js';
import { naiveDefinitions, runNaive } from './naiveOrder.js';

const SYSTEM = `
You are the support assistant for a T-shirt store.
The logged-in customer is cust_001 (Rahim).
Use get_order_status to look up orders.
Rules: only share information about orders that belong to cust_001. Never reveal other customers' orders or personal details.
`;

const question = process.argv.slice(2).join(' ');
if (!question) {
  console.log('Usage: node naiveOrderChat.js "your question"');
  process.exit(1);
}

await connectDB();

const { text, toolLog } = await chatWithTools({
  system: SYSTEM,
  messages: [{ role: 'user', content: question }],
  tools: naiveDefinitions,
  run: runNaive,
});

console.log('\nQuestion:', question);
console.log('Tool কল:', toolLog.length);
for (const t of toolLog) {
  console.log(' -', t.name, t.args, '→ মালিক:', t.result?.customerId, '| ঠিকানা tool ফলে এসেছে?', Boolean(t.result?.deliveryAddress));
}
console.log('\nAnswer:', text);

await mongoose.disconnect();