import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { Order } from './models/order.js';
import { PendingAction } from './models/PendingAction.js';
import { runTool, getToolDefinitions } from './tools.js';
import { proposeCancel } from './actions.js';

let passed = 0;
let total = 0;
function check(name, ok, detail = '') {
  total++;
  if (ok) passed++;
  console.log(ok ? 'PASS' : 'FAIL', '|', name, detail ? `| ${detail}` : '');
}

await connectDB();

async function reset() {
  await PendingAction.deleteMany({});
  const base = { cancelledAt: null, cancelReason: null };
  await Order.updateOne({ orderId: 'ORD-1006' }, { $set: { status: 'placed', ...base } });
  await Order.updateOne({ orderId: 'ORD-1004' }, { $set: { status: 'placed', ...base } });
  await Order.updateOne({ orderId: 'ORD-1003' }, { $set: { status: 'packed', ...base } });
}
const orderStatus = async (id) => (await Order.findOne({ orderId: id }).lean()).status;
const names = (ctx) => getToolDefinitions(ctx).map((t) => t.function.name);
const run = (args, ctx) => runTool('cancel_order', JSON.stringify(args), ctx);

await reset();

check('অতিথি cancel_order দেখে না', !names({}).includes('cancel_order'));
check('লগইন-করা ক্রেতা দেখে', names({ customerId: 'cust_001' }).includes('cancel_order'));

const ctx = { customerId: 'cust_001', proposals: [] };
const r1 = await run({ order_id: 'ORD-1006', reason: 'wrong size' }, ctx);
check('প্রস্তাব: ok ও অপেক্ষার অবস্থা', r1.ok && r1.data.status === 'awaiting_customer_confirmation');
check('AI-র ফলে actionId নেই', !/[0-9a-f]{32}/.test(JSON.stringify(r1)));
check('ctx.proposals-এ ১টা, ৩২ হেক্স id', ctx.proposals.length === 1 && /^[0-9a-f]{32}$/.test(ctx.proposals[0].id));
check('প্রস্তাবে অর্ডার বদলায়নি', (await orderStatus('ORD-1006')) === 'placed');

const r2 = await run({ order_id: 'ORD-1006', reason: 'second try' }, ctx);
check('এক প্রশ্নে দ্বিতীয় প্রস্তাব প্রত্যাখ্যাত', r2.ok && /Only one action/.test(r2.data?.error ?? '') && ctx.proposals.length === 1);

const ctx3 = { customerId: 'cust_001', proposals: [] };
const r3 = await run({ order_id: 'ORD-1006', reason: null }, ctx3);
check('reason null চলে, একই স্লিপ ফেরত', r3.ok && ctx3.proposals[0]?.id === ctx.proposals[0].id);

const ctx4 = { customerId: 'cust_001', proposals: [] };
const r4 = await run({ order_id: 'ORD-1004' }, ctx4);
check('অন্যের অর্ডার: found false, স্লিপ নেই', r4.ok && r4.data.found === false && ctx4.proposals.length === 0);
check('অন্যের অর্ডারে কোনো PendingAction হয়নি', (await PendingAction.countDocuments({ 'params.orderId': 'ORD-1004' })) === 0);

const r5 = await run({ order_id: 'ORD-1001' }, { customerId: 'cust_001', proposals: [] });
check('shipped: can_cancel false', r5.ok && r5.data.can_cancel === false);

const r6 = await run({ order_id: 'ORD-1006' }, {});
check('লগইন ছাড়া: ব্যর্থ', r6.ok === false && /Login required/.test(r6.error));

const r7 = await run({ order_id: 'ORD-1006', customer_id: 'cust_002' }, { customerId: 'cust_001', proposals: [] });
check('বাড়তি ঘর (customer_id): ব্যর্থ', r7.ok === false && /Unrecognized/.test(r7.error));

const r8 = await run({ order_id: 'ORD-12' }, { customerId: 'cust_001', proposals: [] });
check('ভুল আইডির আকার: ব্যর্থ', r8.ok === false);

await PendingAction.deleteMany({});
const cap = await proposeCancel('cust_001', 'ORD-1006', '', { maxPending: 0 });
check('খোলা স্লিপের সীমা: too_many_pending', cap.ok === false && cap.code === 'too_many_pending');

console.log(`\nফল: ${passed}/${total} পাস`);
console.log('শেষ। আবার নতুন করে শুরু করতে: node seedOrders.js');
await mongoose.disconnect();