import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { Order } from './models/Order.js';
import { PendingAction } from './models/PendingAction.js';
import { proposeCancel, confirmAction, rejectAction } from './actions.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
let total = 0;
function check(name, ok, detail = '') {
  total++;
  if (ok) passed++;
  console.log(ok ? 'PASS' : 'FAIL', '|', name, detail ? `| ${detail}` : '');
}

const rahim = 'cust_001';
const karim = 'cust_002';
const mallory = 'cust_003';

await connectDB();

async function reset() {
  await PendingAction.deleteMany({});
  const base = { cancelledAt: null, cancelReason: null };
  await Order.updateOne({ orderId: 'ORD-1006' }, { $set: { status: 'placed', ...base } });
  await Order.updateOne({ orderId: 'ORD-1004' }, { $set: { status: 'placed', ...base } });
  await Order.updateOne({ orderId: 'ORD-1003' }, { $set: { status: 'packed', ...base } });
}
const orderOf = (id) => Order.findOne({ orderId: id }).lean();

await reset();

console.log('--- প্রস্তাব ---');
const p1 = await proposeCancel(rahim, 'ORD-1006', 'wrong size');
check('রহিম নিজের ORD-1006-এর প্রস্তাব দিল', p1.ok && p1.can_cancel && /^[0-9a-f]{32}$/.test(p1.action?.id ?? ''));
check('প্রস্তাবে অর্ডার বদলায়নি', (await orderOf('ORD-1006')).status === 'placed');
check('স্লিপে ঠিকানা/ফোন নেই', !JSON.stringify(p1.action.summary).match(/Dhanmondi|0170/));

const p1b = await proposeCancel(rahim, 'ORD-1006', 'again');
check('একই অর্ডারে আবার প্রস্তাব: একই স্লিপ', p1b.reused === true && p1b.action.id === p1.action.id);

const shipped = await proposeCancel(rahim, 'ORD-1001', '');
check('shipped অর্ডার: can_cancel false', shipped.found && shipped.can_cancel === false && shipped.status === 'shipped');
check('shipped-এ কোনো স্লিপ তৈরি হয়নি', (await PendingAction.countDocuments({ 'params.orderId': 'ORD-1001' })) === 0);

const others = await proposeCancel(rahim, 'ORD-1003', '');
const missing = await proposeCancel(rahim, 'ORD-9999', '');
check('অন্যের অর্ডার ও নেই-এমন অর্ডার: হুবহু একই ফল', JSON.stringify(others) === JSON.stringify(missing) && others.found === false);

check('ভুল আইডির আকার', (await proposeCancel(rahim, 'x; drop', '')).code === 'invalid_order_id');
check('object পরিচয় (NoSQL)', (await proposeCancel({ $ne: 'x' }, 'ORD-1006', '')).code === 'login_required');

console.log('\n--- অন্যের স্লিপে হাত ---');
check('করিম রহিমের স্লিপ অনুমোদন চাইলে: not_found', (await confirmAction(karim, p1.action.id)).code === 'not_found');
check('ম্যালরি রহিমের স্লিপ প্রত্যাখ্যান চাইলে: not_found', (await rejectAction(mallory, p1.action.id)).code === 'not_found');
check('বানানো actionId', (await confirmAction(rahim, 'a'.repeat(32))).code === 'not_found');
check('ভুল আকারের actionId', (await confirmAction(rahim, 'abc')).code === 'not_found');
check('এখনও বাতিল হয়নি', (await orderOf('ORD-1006')).status === 'placed');

console.log('\n--- অনুমোদন ---');
const c1 = await confirmAction(rahim, p1.action.id);
const o1 = await orderOf('ORD-1006');
check('রহিম নিজের স্লিপ অনুমোদন করল: বাতিল', c1.ok && c1.executed === true && o1.status === 'cancelled' && o1.cancelReason === 'wrong size');

const c1b = await confirmAction(rahim, p1.action.id);
const o1b = await orderOf('ORD-1006');
check(
  'ডবল ক্লিক: আবার চলেনি',
  c1b.ok && c1b.alreadyDone === true && c1b.executed === false && o1b.cancelledAt.getTime() === o1.cancelledAt.getTime()
);

const p1c = await proposeCancel(rahim, 'ORD-1006', '');
check('বাতিল হওয়া অর্ডারে আবার প্রস্তাব: can_cancel false', p1c.can_cancel === false && p1c.status === 'cancelled');

console.log('\n--- প্রত্যাখ্যান ---');
const pk = await proposeCancel(karim, 'ORD-1004', 'changed mind');
const rej = await rejectAction(karim, pk.action.id);
check('করিম "না" বলল', rej.ok === true);
const afterRej = await confirmAction(karim, pk.action.id);
check('প্রত্যাখ্যানের পর অনুমোদন চলে না', afterRej.ok === false && afterRej.code === 'rejected');
check('ORD-1004 এখনও placed', (await orderOf('ORD-1004')).status === 'placed');
check('আবার "না": নিরাপদ', (await rejectAction(karim, pk.action.id)).alreadyRejected === true);

console.log('\n--- মেয়াদ ---');
const pe = await proposeCancel(karim, 'ORD-1003', '', { ttlMs: 50 });
await sleep(150);
const ce = await confirmAction(karim, pe.action.id);
check('মেয়াদ শেষ: expired', ce.ok === false && ce.code === 'expired');
check('ORD-1003 এখনও packed', (await orderOf('ORD-1003')).status === 'packed');
check('স্লিপের স্ট্যাটাস expired', (await PendingAction.findOne({ actionId: pe.action.id }).lean()).status === 'expired');

console.log('\n--- একসাথে দুবার চাপা (race) ---');
const pr = await proposeCancel(karim, 'ORD-1004', 'race test');
const [ra, rb] = await Promise.all([confirmAction(karim, pr.action.id), confirmAction(karim, pr.action.id)]);
const winners = [ra, rb].filter((r) => r.executed === true).length;
const other = [ra, rb].find((r) => r.executed !== true);
check('ঠিক একজন জিতল', winners === 1, JSON.stringify([ra.code ?? 'ok', rb.code ?? 'ok']));
check('অন্যজন নিরাপদে ফিরল', other.alreadyDone === true || other.code === 'in_progress', JSON.stringify(other));
check('অর্ডার একবারই বাতিল', (await orderOf('ORD-1004')).status === 'cancelled');

console.log('\n--- প্রস্তাব ও অনুমোদনের মাঝে অবস্থা বদলালে ---');
const ps = await proposeCancel(karim, 'ORD-1003', 'late change');
await Order.updateOne({ orderId: 'ORD-1003' }, { $set: { status: 'shipped' } });
const cs = await confirmAction(karim, ps.action.id);
check('অর্ডার shipped হয়ে গেছে: বাতিল হয়নি', cs.ok === false && cs.code === 'failed', cs.message);
check('ORD-1003 shipped-ই আছে', (await orderOf('ORD-1003')).status === 'shipped');
check('স্লিপ failed', (await PendingAction.findOne({ actionId: ps.action.id }).lean()).status === 'failed');

console.log(`\nফল: ${passed}/${total} পাস`);
console.log('পরীক্ষা শেষ। আবার নতুন করে শুরু করতে: node seedOrders.js');

await mongoose.disconnect();