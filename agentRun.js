import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { runAgent } from './agent.js';
import { AGENT_SYSTEM } from './agentPrompt.js';

const args = process.argv.slice(2);
let customerId = null;
const opts = {};
const flagMap = {
  '--steps': 'maxSteps',
  '--max-tools': 'maxToolCalls',
  '--max-tokens': 'maxTotalTokens',
  '--max-ms': 'maxMs',
};

for (let i = 0; i < args.length; ) {
  if (args[i] === '--as') {
    customerId = args[i + 1];
    args.splice(i, 2);
  } else if (flagMap[args[i]]) {
    opts[flagMap[args[i]]] = Number(args[i + 1]);
    args.splice(i, 2);
  } else if (args[i] === '--no-wrap') {
    opts.wrapUp = false;
    args.splice(i, 1);
  } else {
    i++;
  }
}

const task = args.join(' ');
const badNumber = Object.values(opts).some((v) => typeof v === 'number' && (!Number.isFinite(v) || v < 1));
if (!task || badNumber) {
  console.log(
    'Usage: node agentRun.js [--as cust_001] [--steps N] [--max-tools N] [--max-tokens N] [--max-ms N] [--no-wrap] "task"'
  );
  process.exit(1);
}

function printTrace(result) {
  for (const s of result.trace) {
    console.log(`\n--- STEP ${s.step}  (prompt ${s.promptTokens}, completion ${s.completionTokens}, ${s.ms}ms) ---`);
    if (s.reasoning) console.log('THINK :', s.reasoning.replace(/\s+/g, ' ').slice(0, 300));
    if (s.said) console.log('SAID  :', s.said);
    for (const c of s.calls) {
      console.log(`ACT   : ${c.name}(${c.args})${c.cached ? '  [CACHED]' : ''}`);
      const shown = c.ok ? JSON.stringify(c.result) : `ERROR: ${c.result}`;
      console.log('RESULT:', shown.length > 400 ? shown.slice(0, 400) + '...' : shown);
    }
  }
  const t = result.totals;
  console.log('\n=== SUMMARY ===');
  console.log('stopReason   :', result.stopReason, result.wrapped ? '(শেষ-উত্তর লেখা হয়েছে)' : '');
  console.log('steps        :', result.trace.length);
  console.log('tool calls   :', t.toolCalls);
  console.log('LLM calls    :', t.llmCalls);
  console.log('prompt tokens:', t.promptTokens);
  console.log('compl. tokens:', t.completionTokens);
  console.log('elapsed      :', t.elapsedMs, 'ms');
}

await connectDB();
try {
  const result = await runAgent({
    system: AGENT_SYSTEM,
    task,
    ctx: customerId ? { customerId } : {},
    ...opts,
  });

  printTrace(result);
  console.log('\nFINAL ANSWER:', result.answer || '(কোনো উত্তর নেই)');
} catch (err) {
  console.error('Agent error:', err.message);
} finally {
  await mongoose.disconnect();
}