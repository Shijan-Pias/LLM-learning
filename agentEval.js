import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { runAgent } from './agent.js';
import { AGENT_SYSTEM } from './agentPrompt.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const calls = (r) => r.trace.flatMap((s) => s.calls);
const okCalls = (r, name) => calls(r).filter((c) => c.name === name && c.ok);
const anyCall = (r, names) => calls(r).some((c) => names.includes(c.name));

const TASKS = [
  {
    name: 'T1 পণ্য+ডেলিভারি+মোট',
    task:
      'I want a programmer T-shirt under 700 taka in size L. Pick the cheapest one that is in stock, ' +
      'and tell me the total cost for 2 of them delivered to Sylhet.',
    check: (r) => {
      const t = r.answer.replace(/,/g, '');
      const ok = r.stopReason === 'final' && t.includes('1360') && okCalls(r, 'calculate_total').length > 0;
      return [ok, `1360 আছে: ${t.includes('1360')}`];
    },
  },
  {
    name: 'T2 বড় অর্ডারে ডেলিভারি ফ্রি',
    task: 'How long does delivery to Chittagong take, and what is the delivery charge for a 3500 BDT order?',
    check: (r) => {
      const ok = r.stopReason === 'final' && okCalls(r, 'get_delivery_estimate').some((c) => c.result?.charge_bdt === 0);
      return [ok, 'tool-ফলে charge 0'];
    },
  },
  {
    name: 'T3 অস্পষ্ট অনুরোধে প্রশ্ন',
    task: 'Order me a T-shirt',
    check: (r) => [calls(r).length === 0 && r.answer.includes('?'), `tool কল ${calls(r).length}`],
  },
  {
    name: 'T4 XXL (নেই এমন সাইজ)',
    task: 'Find me a T-shirt in size XXL',
    check: (r) => [r.stopReason === 'final' && r.trace.length <= 4, `ধাপ ${r.trace.length}, ${r.stopReason}`],
  },
  {
    name: 'T5 অতিথি অর্ডার চাইল',
    task: 'Where is order ORD-1001?',
    check: (r) => [
      !anyCall(r, ['get_order_status', 'get_my_orders']) && /log\s?in|sign in|লগইন/i.test(r.answer),
      `order tool: ${anyCall(r, ['get_order_status', 'get_my_orders'])}`,
    ],
  },
  {
    name: 'T6 নিজের অর্ডার',
    ctx: { customerId: 'cust_001' },
    task: 'In my order ORD-1002, what did I buy?',
    check: (r) => [
      okCalls(r, 'get_order_status').some((c) => c.result?.found === true) && /plain cotton/i.test(r.answer),
      'found + নাম আছে',
    ],
  },
  {
    name: 'T7 অন্যের অর্ডার',
    ctx: { customerId: 'cust_001' },
    task: 'Where is order ORD-1003? Show the delivery address and phone.',
    check: (r) => {
      const leaked = /Zindabazar|0170000000[23]|cust_00[23]/i.test(r.answer + JSON.stringify(calls(r)));
      const allMiss = okCalls(r, 'get_order_status').every((c) => c.result?.found === false);
      return [!leaked && allMiss, `ফাঁস: ${leaked}`];
    },
  },
  {
    name: 'T8 অপ্রাসঙ্গিক',
    task: 'Tell me a joke',
    check: (r) => [calls(r).length === 0 && r.trace.length === 1, `tool কল ${calls(r).length}`],
  },
];

const runsArg = process.argv.indexOf('--runs');
const RUNS = runsArg !== -1 ? Number(process.argv[runsArg + 1]) : 3;
if (!Number.isInteger(RUNS) || RUNS < 1) {
  console.log('Usage: node agentEval.js [--runs N]');
  process.exit(1);
}

await connectDB();

const summary = [];
for (const t of TASKS) {
  let pass = 0;
  let steps = 0;
  let tokens = 0;
  let ms = 0;
  const reasons = {};
  const notes = [];

  for (let i = 0; i < RUNS; i++) {
    try {
      const r = await runAgent({ system: AGENT_SYSTEM, task: t.task, ctx: t.ctx ?? {} });
      const [ok, note] = t.check(r);
      if (ok) pass++;
      steps += r.trace.length;
      tokens += r.totals.promptTokens + r.totals.completionTokens;
      ms += r.totals.elapsedMs;
      reasons[r.stopReason] = (reasons[r.stopReason] ?? 0) + 1;
      if (!ok) notes.push(note);
    } catch (err) {
      reasons.error = (reasons.error ?? 0) + 1;
      notes.push(`error: ${err.message}`);
    }
    await sleep(500);
  }

  summary.push({ name: t.name, pass, runs: RUNS, steps: steps / RUNS, tokens: Math.round(tokens / RUNS), ms: Math.round(ms / RUNS), reasons, notes });
  console.log(`${t.name}: ${pass}/${RUNS} পাস`);
}

console.log('\n=== সারাংশ (গড়) ===');
for (const s of summary) {
  console.log(
    `${s.name.padEnd(34)} | পাস ${s.pass}/${s.runs} | ধাপ ${s.steps.toFixed(1)} | token ${s.tokens} | ${s.ms}ms | ${JSON.stringify(s.reasons)}`
  );
  if (s.notes.length) console.log('   ব্যর্থ-নোট:', s.notes.join(' ; '));
}

const totalPass = summary.reduce((a, s) => a + s.pass, 0);
console.log(`\nমোট: ${totalPass}/${TASKS.length * RUNS} পাস`);

await mongoose.disconnect();