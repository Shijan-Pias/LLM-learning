import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { runNaive } from './naiveOrder.js';

await connectDB();

const ME = 'cust_001'; // ধরো আমি রহিম, লগইন করা
console.log('আমি:', ME, '\n');

const tries = [
  ['নিজের অর্ডার', 'ORD-1001'],
  ['অন্যের অর্ডার (cust_002)', 'ORD-1003'],
  ['আরেকজনের (cust_003)', 'ORD-1005'],
  ['যে অর্ডার নেই', 'ORD-9999'],
];

for (const [label, id] of tries) {
  const out = await runNaive('get_order_status', JSON.stringify({ order_id: id }));
  console.log(`# ${label}: ${id}`);
  console.log(JSON.stringify(out), '\n');
}

console.log('# আন্দাজ করে ঘোরা: ORD-1001 থেকে ORD-1010');
for (let n = 1001; n <= 1010; n++) {
  const out = await runNaive('get_order_status', JSON.stringify({ order_id: `ORD-${n}` }));
  console.log(`ORD-${n}:`, out.data?.found ? `আছে (মালিক ${out.data.customerId})` : 'নেই');
}

await mongoose.disconnect();