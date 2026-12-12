import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { runTool } from './tools.js';

await connectDB();

const cases = [
  ['ঠিক: কালো, L', '{"color":"black","size":"L"}'],
  ['ঠিক: retro', '{"query":"retro"}'],
  ['ঠিক: ৬০০ টাকার মধ্যে', '{"max_price_bdt":600}'],
  ['ঠিক: স্টক নেই এমন (ninja)', '{"query":"ninja"}'],
  ['ভুল: XXL সাইজ', '{"size":"XXL"}'],
  ['ভুল: limit অনেক বড়', '{"limit":1000000}'],
  ['ভুল: বাড়তি ঘর', '{"hack":"drop everything"}'],
  ['ভুল: ভাঙা JSON', '{color:'],
  ['বিশেষ চিহ্ন: .*', '{"query":".*"}'],
  ['ভুল ধরন: দাম লেখা', '{"max_price_bdt":"cheap"}'],
];

for (const [label, args] of cases) {
  const out = await runTool('find_products', args);
  console.log(`\n# ${label}\nargs: ${args}\n→`, JSON.stringify(out));
}

console.log('\n# অজানা tool');
console.log('→', JSON.stringify(await runTool('delete_everything', '{}')));

await mongoose.disconnect();