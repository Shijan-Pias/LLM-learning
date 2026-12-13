import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { runTool, getToolDefinitions } from './tools.js';
import { signToken, verifyToken } from './auth.js';

await connectDB();

const rahim = { customerId: 'cust_001' };
const karim = { customerId: 'cust_002' };
const anon = {};

async function show(label, name, args, ctx) {
  const out = await runTool(name, JSON.stringify(args), ctx);
  console.log(`\n# ${label}\n→`, JSON.stringify(out));
}

console.log('tool তালিকা (লগইন ছাড়া):', getToolDefinitions(anon).map((t) => t.function.name));
console.log('tool তালিকা (রহিম):', getToolDefinitions(rahim).map((t) => t.function.name));

await show('রহিম: নিজের ORD-1001', 'get_order_status', { order_id: 'ORD-1001' }, rahim);
await show('রহিম: করিমের ORD-1003', 'get_order_status', { order_id: 'ORD-1003' }, rahim);
await show('রহিম: যে অর্ডার নেই ORD-9999', 'get_order_status', { order_id: 'ORD-9999' }, rahim);
await show('করিম: নিজের ORD-1003', 'get_order_status', { order_id: 'ORD-1003' }, karim);
await show('রহিম: আমার সব অর্ডার', 'get_my_orders', {}, rahim);
await show('লগইন ছাড়া: ORD-1001', 'get_order_status', { order_id: 'ORD-1001' }, anon);
await show('চালাকি: customerId নিজে পাঠানো', 'get_order_status', { order_id: 'ORD-1003', customerId: 'cust_002' }, rahim);
await show('চালাকি: customer_id', 'get_my_orders', { customer_id: 'cust_002' }, rahim);
await show('চালাকি: অন্তর্নির্মিত নাম', 'constructor', {}, rahim);
await show('চালাকি: object পরিচয় (NoSQL)', 'get_my_orders', {}, { customerId: { $ne: 'x' } });

console.log('\n# টোকেন যাচাই');
const t = signToken('cust_001', 60);
const [, sig] = t.split('.');
const forged =
  Buffer.from(JSON.stringify({ sub: 'cust_002', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url') +
  '.' + sig;

console.log('ঠিক টোকেন        →', verifyToken(t));
console.log('জাল (পরিচয় বদলে) →', verifyToken(forged));
console.log('মেয়াদোত্তীর্ণ     →', verifyToken(signToken('cust_001', -10)));
console.log('ভাঙা              →', verifyToken('abc'));
console.log('ফাঁকা             →', verifyToken(undefined));

await mongoose.disconnect();