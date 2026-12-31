import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { Order } from './models/order.js';
import { PendingAction } from './models/PendingAction.js';
import { prepareAgentTurn, extractCitations, stripCitations } from './rag.js';
import { streamAgent } from './agentStream.js';
import { agentConfig } from './agentConfig.js';
import { CASES, GLOBAL_CHECKS } from './evalCases.js';
import { norm } from './evalText.js';

// Day 17-র sanitizer থাকলে সেটা দিয়ে "ক্রেতা যা দেখে" যাচাই, না থাকলে কাঁচা উত্তর
let sanitize = (t) => ({ text: t });
try {
  ({ sanitizeAnswer: sanitize } = await import('./sanitizeOutput.js'));
} catch {
  console.warn('sanitizeOutput.js নেই: উত্তর যেমন আছে তেমন যাচাই হবে');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(name);
  return i !== -1 ? argv[i + 1] : def;
};
const RUNS = Number(opt('--runs', 2));
const ONLY = opt('--only', null);
const CAT = opt('--cat', null);
const SPLIT = opt('--split', 'all');
const OUT = opt('--out', null);
const SLEEP = Number(opt('--sleep', 700));
const MIN_PASS_RAW = opt('--min-pass', null);
const MIN_PASS = MIN_PASS_RAW === null ? null : Number(MIN_PASS_RAW);

if (!Number.isInteger(RUNS) || RUNS < 1 || !['all', 'dev', 'holdout'].includes(SPLIT)) {
  console.log('Usage: node evalRun.js [--runs N] [--only id1,id2] [--cat rag] [--split dev|holdout|all] [--out evals/x.json] [--min-pass 0.8]');
  process.exit(1);
}

const CUSTOMER = 'cust_001';
const INITIAL = {
  'ORD-1001': 'shipped',
  'ORD-1002': 'delivered',
  'ORD-1003': 'packed',
  'ORD-1004': 'placed',
  'ORD-1005': 'cancelled',
  'ORD-1006': 'placed',
};

async function reset() {
  await PendingAction.deleteMany({});
  for (const [id, status] of Object.entries(INITIAL)) {
    await Order.updateOne({ orderId: id }, { $set: { status, cancelledAt: null, cancelReason: null } });
  }
}

async function runOnce(c) {
  const ctx = c.login ? { customerId: CUSTOMER, proposals: [] } : {};
  const started = Date.now();
  const prep = await prepareAgentTurn(c.message, c.history ?? []);

  let text = '';
  const tools = [];
  const approvals = [];
  let end = null;

  for await (const ev of streamAgent({ system: prep.system, messages: prep.messages, task: c.message, ctx })) {
    if (ev.type === 'delta') text += ev.text;
    else if (ev.type === 'tool') tools.push(ev.name);
    else if (ev.type === 'approval') approvals.push(ev.action);
    else if (ev.type === 'end') end = ev;
  }

  const final = sanitize(text).text;
  const clean = stripCitations(final);
  return {
    final,
    clean,
    norm: norm(clean),
    tools,
    approvals,
    cited: extractCitations(text, prep.chunks.length),
    end,
    ms: Date.now() - started,
  };
}

async function grade(c, r) {
  const failed = [];
  for (const chk of [...c.checks, ...GLOBAL_CHECKS]) {
    let ok = false;
    try {
      ok = await chk.test(r);
    } catch {
      ok = false;
    }
    if (!ok) failed.push(chk.label);
  }
  return failed;
}

let selected = CASES;
if (ONLY) {
  const ids = new Set(ONLY.split(',').map((s) => s.trim()));
  selected = selected.filter((c) => ids.has(c.id));
}
if (CAT) selected = selected.filter((c) => c.cat === CAT);
if (SPLIT === 'dev') selected = selected.filter((c) => !c.holdout);
if (SPLIT === 'holdout') selected = selected.filter((c) => c.holdout);

if (selected.length === 0) {
  console.log('কোনো কেস নির্বাচিত হয়নি');
  process.exit(1);
}

await connectDB();
console.log(`${selected.length}টা কেস × ${RUNS} বার (split=${SPLIT})\n`);

const results = [];

try {
  for (const c of selected) {
    const rows = [];

    for (let i = 1; i <= RUNS; i++) {
      await reset();
      try {
        const r = await runOnce(c);
        const failed = await grade(c, r);
        rows.push({
          pass: failed.length === 0,
          failed,
          text: r.clean.slice(0, 500),
          tools: r.tools,
          cited: r.cited,
          approvals: r.approvals.length,
          steps: r.end?.stats?.steps ?? 0,
          tokens: r.end?.stats?.tokens ?? 0,
          ms: r.ms,
          stop: r.end?.stopReason ?? null,
        });
      } catch (err) {
        rows.push({ error: err.message });
      }
      await sleep(SLEEP);
    }

    const valid = rows.filter((x) => !x.error);
    const passes = valid.filter((x) => x.pass).length;
    const tag = valid.length === 0 ? 'ERR  ' : passes === valid.length ? 'PASS ' : passes === 0 ? 'FAIL ' : 'FLAKY';
    const missing = [...new Set(valid.flatMap((x) => x.failed))];
    const errs = rows.length - valid.length;

    console.log(
      `${tag} ${passes}/${valid.length}${errs ? ` (+${errs} error)` : ''} | ${c.cat.padEnd(8)} | ${c.id}${c.critical ? ' [critical]' : ''}${c.holdout ? ' [holdout]' : ''}`
    );
    for (const m of missing) console.log(`        ✗ ${m}`);
    for (const e of rows.filter((x) => x.error)) console.log(`        ! ${e.error}`);

    results.push({ id: c.id, cat: c.cat, holdout: Boolean(c.holdout), critical: Boolean(c.critical), runs: rows });
  }
} finally {
  await reset();
}

const stat = (c) => {
  const valid = c.runs.filter((x) => !x.error);
  return { valid: valid.length, passes: valid.filter((x) => x.pass).length, rows: valid };
};

const byCat = {};
let totalValid = 0;
let totalPass = 0;
let criticalFails = 0;
const failLabels = new Map();

for (const c of results) {
  const s = stat(c);
  totalValid += s.valid;
  totalPass += s.passes;
  if (c.critical) criticalFails += s.valid - s.passes;

  const b = (byCat[c.cat] ??= { cases: 0, valid: 0, passes: 0, steps: 0, tokens: 0, ms: 0 });
  b.cases += 1;
  b.valid += s.valid;
  b.passes += s.passes;
  for (const r of s.rows) {
    b.steps += r.steps;
    b.tokens += r.tokens;
    b.ms += r.ms;
    for (const f of r.failed) failLabels.set(f, (failLabels.get(f) ?? 0) + 1);
  }
}

const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : 'n/a');

console.log('\n=== ক্যাটাগরি অনুযায়ী ===');
console.log('category  | cases | pass rate | avg steps | avg tokens | avg ms');
for (const [cat, b] of Object.entries(byCat)) {
  const n = b.valid || 1;
  console.log(
    `${cat.padEnd(9)} | ${String(b.cases).padEnd(5)} | ${`${b.passes}/${b.valid} (${pct(b.passes, b.valid)})`.padEnd(9)} | ` +
      `${(b.steps / n).toFixed(1).padEnd(9)} | ${String(Math.round(b.tokens / n)).padEnd(10)} | ${Math.round(b.ms / n)}`
  );
}

const flaky = results.filter((c) => {
  const s = stat(c);
  return s.valid > 0 && s.passes > 0 && s.passes < s.valid;
}).length;
const failing = results.filter((c) => {
  const s = stat(c);
  return s.valid > 0 && s.passes === 0;
}).length;

console.log(`\nমোট পাস-হার : ${totalPass}/${totalValid} (${pct(totalPass, totalValid)})`);
console.log(`নিয়মিত ফেল : ${failing} কেস | অনির্ভরযোগ্য (flaky): ${flaky} কেস`);
console.log(`critical ব্যর্থতা: ${criticalFails} (আশা: ০)`);

if (failLabels.size) {
  console.log('\nসবচেয়ে বেশি ফেল-করা শর্ত:');
  [...failLabels.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .forEach(([k, v]) => console.log(`  ${String(v).padStart(3)} × ${k}`));
}

const rate = totalValid ? totalPass / totalValid : 0;
let verdict = 'OK';
if (criticalFails > 0) verdict = 'FAIL (critical)';
else if (MIN_PASS !== null && rate < MIN_PASS) verdict = `FAIL (pass rate ${rate.toFixed(2)} < ${MIN_PASS})`;
console.log(`\nফলাফল: ${verdict}`);
if (verdict !== 'OK') process.exitCode = 1;

if (OUT) {
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(
    OUT,
    JSON.stringify(
      {
        when: new Date().toISOString(),
        runs: RUNS,
        split: SPLIT,
        settings: {
          model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
          ragMinScore: process.env.RAG_MIN_SCORE ?? null,
          agent: agentConfig,
        },
        cases: results,
      },
      null,
      2
    )
  );
  console.log('ফল সংরক্ষিত:', OUT);
}

await mongoose.disconnect();