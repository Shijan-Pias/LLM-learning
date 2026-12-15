import { runTool } from './tools.js';
import mongoose from 'mongoose';
import { connectDB } from './db.js';
await connectDB();

const cases = [
  ['সব null', { query: 'retro', color: null, size: null, max_price_bdt: null, limit: null }],
  ['কিছু null', { color: 'black', size: 'L', query: null }],
  ['ভুল size', { size: 'XXL' }],
  ['null আর বাড়তি ঘর', { color: null, hack: 1 }],
];

for (const [label, args] of cases) {
  const out = await runTool('find_products', JSON.stringify(args), {});
  console.log(`# ${label}\n→`, JSON.stringify(out).slice(0, 200), '\n');
}

await mongoose.disconnect();