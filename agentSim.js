import { runAgent } from './agent.js';

const call = (name, args, id = `c${Math.random().toString(36).slice(2, 7)}`) => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
});

// নকল model: steps তালিকার ক্রমে বার্তা ফেরত দেয়। tools খালি হলে (শেষ-উত্তর) আলাদা লেখা দেয়
function scripted(steps, usage = { prompt_tokens: 100, completion_tokens: 20 }) {
  let i = 0;
  return async (messages, tools) => {
    if (!tools || tools.length === 0) {
      return { choice: { message: { content: 'WRAP-UP: আংশিক ফল জানালাম।' } }, usage };
    }
    const msg = steps[Math.min(i++, steps.length - 1)];
    return { choice: { message: msg }, usage };
  };
}

let passed = 0;
let total = 0;
function check(name, ok, detail = '') {
  total++;
  if (ok) passed++;
  console.log(ok ? 'PASS' : 'FAIL', '|', name, detail ? `| ${detail}` : '');
}

const SYS = 'test';
const TASK = 'test task';

// ১. স্বাভাবিক: ১টা tool, তারপর উত্তর
{
  const r = await runAgent({
    system: SYS, task: TASK,
    model: scripted([
      { tool_calls: [call('get_delivery_estimate', { city: 'Dhaka' })] },
      { content: 'Delivery takes 1-2 days.' },
    ]),
  });
  check('স্বাভাবিক: final', r.stopReason === 'final' && r.answer.includes('1-2') && r.trace.length === 2 && !r.wrapped);
}

// ২. একই কাজ বারবার: ২য় বার ক্যাশ, ৩য় বার থামা
{
  const same = call('get_delivery_estimate', { city: 'Sylhet' });
  const r = await runAgent({
    system: SYS, task: TASK,
    model: scripted([{ tool_calls: [same] }]), // প্রতি ধাপে একই চাওয়া
  });
  const cachedCount = r.trace.flatMap((s) => s.calls).filter((c) => c.cached).length;
  check('ঘুরপাক: repeated_call', r.stopReason === 'repeated_call' && r.totals.toolCalls === 1, `tool চলেছে ${r.totals.toolCalls} বার`);
  check('ঘুরপাক: শেষ-উত্তর লেখা হয়েছে', r.wrapped && r.answer.startsWith('WRAP-UP'));
  check('ঘুরপাক: ২টা ক্যাশ-চাওয়া', cachedCount >= 1, `cached=${cachedCount}`);
}

// ৩. ঘরের ক্রম বদলালেও একই চাওয়া ধরা
{
  const r = await runAgent({
    system: SYS, task: TASK,
    model: scripted([
      { tool_calls: [call('get_delivery_estimate', { city: 'Sylhet', order_total_bdt: 500 })] },
      { tool_calls: [call('get_delivery_estimate', { order_total_bdt: 500, city: 'Sylhet' })] },
      { tool_calls: [call('get_delivery_estimate', { city: 'Sylhet', order_total_bdt: 500 })] },
    ]),
  });
  check('ঘরের ক্রম বদল: তবুও একই চাওয়া', r.stopReason === 'repeated_call' && r.totals.toolCalls === 1);
}

// ৪. পরপর ৩ ভুল
{
  const bad = (qty) => call('calculate_total', { items: [{ name: 'A', unit_price_bdt: 100, qty }] });
  const r = await runAgent({
    system: SYS, task: TASK,
    model: scripted([
      { tool_calls: [bad(0)] },
      { tool_calls: [bad(-1)] },
      { tool_calls: [bad(0.5)] },
      { tool_calls: [bad(99)] },
    ]),
  });
  check('পরপর ৩ ভুল: too_many_errors', r.stopReason === 'too_many_errors' && r.trace.length === 3, `ধাপ ${r.trace.length}`);
}

// ৫. ভুলের পর সফল হলে গণনা শূন্য
{
  const r = await runAgent({
    system: SYS, task: TASK,
    model: scripted([
      { tool_calls: [call('calculate_total', { items: [{ name: 'A', unit_price_bdt: 100, qty: 0 }] })] },
      { tool_calls: [call('calculate_total', { items: [{ name: 'A', unit_price_bdt: 100, qty: 2 }] })] },
      { content: 'Total is 200.' },
    ]),
  });
  check('ভুল শুধরে সফল: final', r.stopReason === 'final' && r.answer.includes('200'));
}

// ৬. ধাপের সীমা
{
  const r = await runAgent({
    system: SYS, task: TASK, maxSteps: 3,
    model: scripted([
      { tool_calls: [call('get_delivery_estimate', { city: 'A' })] },
      { tool_calls: [call('get_delivery_estimate', { city: 'B' })] },
      { tool_calls: [call('get_delivery_estimate', { city: 'C' })] },
      { tool_calls: [call('get_delivery_estimate', { city: 'D' })] },
    ]),
  });
  check('max_steps', r.stopReason === 'max_steps' && r.trace.length === 3 && r.wrapped);
}

// ৭. tool সংখ্যার সীমা
{
  const r = await runAgent({
    system: SYS, task: TASK, maxToolCalls: 2,
    model: scripted([
      { tool_calls: [call('get_delivery_estimate', { city: 'A' })] },
      { tool_calls: [call('get_delivery_estimate', { city: 'B' })] },
      { tool_calls: [call('get_delivery_estimate', { city: 'C' })] },
    ]),
  });
  check('max_tool_calls', r.stopReason === 'max_tool_calls' && r.totals.toolCalls === 2, `চলেছে ${r.totals.toolCalls}`);
}

// ৮. token সীমা
{
  const r = await runAgent({
    system: SYS, task: TASK, maxTotalTokens: 200,
    model: scripted([
      { tool_calls: [call('get_delivery_estimate', { city: 'A' })] },
      { tool_calls: [call('get_delivery_estimate', { city: 'B' })] },
      { tool_calls: [call('get_delivery_estimate', { city: 'C' })] },
    ]), // প্রতি কলে ১২০ token: ২ কলে ২৪০ ≥ ২০০
  });
  check('budget_tokens', r.stopReason === 'budget_tokens' && r.trace.length === 2, `ধাপ ${r.trace.length}`);
}

// ৯. সময়ের সীমা (model কখনও উত্তর দেয় না)
{
  const hang = async (messages, tools, signal) => {
    if (!tools || tools.length === 0) {
      return { choice: { message: { content: 'WRAP-UP: সময় শেষ।' } }, usage: {} };
    }
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    });
  };
  const t0 = Date.now();
  const r = await runAgent({ system: SYS, task: TASK, maxMs: 300, model: hang });
  const took = Date.now() - t0;
  check('timeout', r.stopReason === 'timeout' && r.answer.startsWith('WRAP-UP'), `${took}ms`);
}

// ১০. বাইরে থেকে বাতিল
{
  const controller = new AbortController();
  const hang = async (messages, tools, signal) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  setTimeout(() => controller.abort(), 100);
  const r = await runAgent({ system: SYS, task: TASK, model: hang, signal: controller.signal });
  check('aborted: শেষ-উত্তর নেই', r.stopReason === 'aborted' && !r.wrapped && r.answer === '');
}

// ১১. শেষ-উত্তর বন্ধ করা
{
  const r = await runAgent({
    system: SYS, task: TASK, maxSteps: 1, wrapUp: false,
    model: scripted([{ tool_calls: [call('get_delivery_estimate', { city: 'A' })] }]),
  });
  check('wrapUp: false হলে উত্তর খালি', r.stopReason === 'max_steps' && r.answer === '' && !r.wrapped);
}

// ১২. অজানা tool ও অনুমোদনহীন tool
{
  const r = await runAgent({
    system: SYS, task: TASK,
    model: scripted([
      { tool_calls: [call('delete_everything', {})] },
      { tool_calls: [call('get_order_status', { order_id: 'ORD-1001' })] },
      { content: 'Sorry, I cannot do that.' },
    ]),
  });
  const calls = r.trace.flatMap((s) => s.calls);
  check('অজানা ও অনুমোদনহীন tool: ফল ব্যর্থ', calls.length === 2 && calls.every((c) => c.ok === false), calls.map((c) => c.result).join(' | '));
}

console.log(`\nফল: ${passed}/${total} পাস`);