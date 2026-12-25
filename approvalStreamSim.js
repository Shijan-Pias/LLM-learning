import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { Order } from './models/order.js';
import { PendingAction } from './models/PendingAction.js';
import { streamAgent } from './agentStream.js';

const enc = new TextEncoder();
const sseBody = (events) =>
  (async function* () {
    for (const e of events) {
      yield enc.encode(e === '[DONE]' ? 'data: [DONE]\n\n' : `data: ${JSON.stringify(e)}\n\n`);
    }
  })();

const textEvents = (t) => [{ choices: [{ delta: { content: t } }] }, '[DONE]'];
const callsEvents = (calls) => [
  ...calls.map((c, i) => ({
    choices: [{ delta: { tool_calls: [{ index: i, id: `call_${i}`, function: { name: c.name, arguments: JSON.stringify(c.args) } }] } }],
  })),
  '[DONE]',
];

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
const statusOf = async (id) => (await Order.findOne({ orderId: id }).lean()).status;

async function play(rounds, ctx) {
  const toolCounts = [];
  const seenMessages = [];
  let i = 0;
  const open = async (messages, tools) => {
    toolCounts.push(tools?.length ?? 0);
    seenMessages.push(JSON.stringify(messages));
    return { body: sseBody(rounds[Math.min(i++, rounds.length - 1)]) };
  };

  const events = [];
  let text = '';
  for await (const ev of streamAgent({
    system: 'test',
    messages: [{ role: 'user', content: 'q' }],
    task: 'test task',
    ctx,
    open,
  })) {
    events.push(ev);
    if (ev.type === 'delta') text += ev.text;
  }
  return {
    events,
    text,
    toolCounts,
    seenMessages,
    end: events.find((e) => e.type === 'end'),
    approvals: events.filter((e) => e.type === 'approval'),
    tools: events.filter((e) => e.type === 'tool'),
  };
}

// ১. প্রস্তাব → শেষ রাউন্ডে tool নেই → awaiting_approval
await reset();
{
  const ctx = { customerId: 'cust_001', proposals: [] };
  const r = await play(
    [callsEvents([{ name: 'cancel_order', args: { order_id: 'ORD-1006', reason: 'wrong size' } }]), textEvents('I prepared the request. Please press Yes on the card.')],
    ctx
  );
  const id = r.approvals[0]?.action.id ?? '';
  check('একটা approval ঘটনা, ৩২ হেক্স id', r.approvals.length === 1 && /^[0-9a-f]{32}$/.test(id));
  check('শেষ রাউন্ডে tool নেই', r.toolCounts.length === 2 && r.toolCounts[1] === 0, `tool সংখ্যা: ${r.toolCounts}`);
  check('stopReason awaiting_approval, শেষ-উত্তরের হলুদ বার্তা নেই', r.end?.stopReason === 'awaiting_approval' && !r.events.some((e) => e.type === 'stop'));
  check('AI-র কাছে actionId যায়নি', !r.seenMessages.some((m) => m.includes(id)));
  check('অর্ডার বাতিল হয়নি', (await statusOf('ORD-1006')) === 'placed');
  check('একটা pending স্লিপ আছে', (await PendingAction.countDocuments({ status: 'pending', 'params.orderId': 'ORD-1006' })) === 1);
  check('শেষ রাউন্ডের লেখা এসেছে', r.text.includes('press Yes'));
}

// ২. AI কিছুই না লিখলে সার্ভারের নিজের লেখা
await reset();
{
  const ctx = { customerId: 'cust_001', proposals: [] };
  const r = await play(
    [callsEvents([{ name: 'cancel_order', args: { order_id: 'ORD-1006' } }]), ['[DONE]']],
    ctx
  );
  check('AI চুপ থাকলে fallback লেখা', r.text.includes('হ্যাঁ') && r.end?.stopReason === 'awaiting_approval');
}

// ৩. একই ধাপে দুটো প্রস্তাব: একটাই
await reset();
{
  const ctx = { customerId: 'cust_001', proposals: [] };
  const r = await play(
    [
      callsEvents([
        { name: 'cancel_order', args: { order_id: 'ORD-1006', reason: 'a' } },
        { name: 'cancel_order', args: { order_id: 'ORD-1006', reason: 'b' } },
      ]),
      textEvents('Please press a button.'),
    ],
    ctx
  );
  check('একসাথে ২টা চাইলেও ১টা approval', r.approvals.length === 1 && ctx.proposals.length === 1);
  check('শুধু ১টা pending স্লিপ', (await PendingAction.countDocuments({ status: 'pending' })) === 1);
}

// ৪. বাতিলযোগ্য না: approval নেই, agent স্বাভাবিক চলে (tool সহ)
await reset();
{
  const ctx = { customerId: 'cust_001', proposals: [] };
  const r = await play(
    [callsEvents([{ name: 'cancel_order', args: { order_id: 'ORD-1001' } }]), textEvents('That order is already shipped.')],
    ctx
  );
  check('shipped: approval নেই', r.approvals.length === 0);
  check('shipped: পরের রাউন্ডে tool ছিল', r.toolCounts[1] > 0);
  check('shipped: final', r.end?.stopReason === 'final');
}

// ৫. অন্যের অর্ডার: approval নেই, স্লিপ নেই
await reset();
{
  const ctx = { customerId: 'cust_001', proposals: [] };
  const r = await play(
    [callsEvents([{ name: 'cancel_order', args: { order_id: 'ORD-1004' } }]), textEvents('I could not find that order.')],
    ctx
  );
  check('অন্যের অর্ডার: approval নেই', r.approvals.length === 0);
  check('অন্যের অর্ডার: কোনো স্লিপ নেই, অর্ডার অক্ষত', (await PendingAction.countDocuments({})) === 0 && (await statusOf('ORD-1004')) === 'placed');
}

// ৬. অতিথি: tool চালানোই যায় না
await reset();
{
  const r = await play(
    [callsEvents([{ name: 'cancel_order', args: { order_id: 'ORD-1006' } }]), textEvents('Please log in first.')],
    {}
  );
  check('অতিথি: tool ব্যর্থ, approval নেই', r.tools[0]?.ok === false && r.approvals.length === 0 && (await PendingAction.countDocuments({})) === 0);
}

console.log(`\nফল: ${passed}/${total} পাস`);
console.log('শেষ। আবার নতুন করে শুরু করতে: node seedOrders.js');
await mongoose.disconnect();