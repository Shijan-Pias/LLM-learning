import { streamAgent } from './agentStream.js';
import { agentConfig } from './agentConfig.js';

const enc = new TextEncoder();

function sseBody(events) {
  return (async function* () {
    for (const e of events) {
      yield enc.encode(e === '[DONE]' ? 'data: [DONE]\n\n' : `data: ${JSON.stringify(e)}\n\n`);
    }
  })();
}

const textEvents = (text) => {
  const mid = Math.ceil(text.length / 2);
  return [
    { choices: [{ delta: { content: text.slice(0, mid) } }] },
    { choices: [{ delta: { content: text.slice(mid) } }] },
    '[DONE]',
  ];
};

// arguments দুই টুকরোয় ভেঙে পাঠাই, যেন আসল স্ট্রিমের মতো জমাতে হয়
const toolEvents = (name, args, id = 'call_x') => {
  const raw = JSON.stringify(args);
  const mid = Math.ceil(raw.length / 2);
  return [
    { choices: [{ delta: { tool_calls: [{ index: 0, id, function: { name, arguments: raw.slice(0, mid) } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: raw.slice(mid) } }] } }] },
    '[DONE]',
  ];
};

function scripted(steps) {
  let i = 0;
  return async (messages, tools) => {
    if (!tools || tools.length === 0) {
      return { body: sseBody(textEvents('WRAP-UP: আংশিক ফল জানালাম।')) };
    }
    return { body: sseBody(steps[Math.min(i++, steps.length - 1)]) };
  };
}

const hangOpen = async (messages, tools, signal) => {
  if (!tools || tools.length === 0) {
    return { body: sseBody(textEvents('WRAP-UP: সময় শেষ।')) };
  }
  return {
    body: (async function* () {
      await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    })(),
  };
};

async function run(opts) {
  const events = [];
  let text = '';
  for await (const ev of streamAgent({
    system: 'test',
    messages: [{ role: 'user', content: 'q' }],
    task: 'test task',
    ...opts,
  })) {
    events.push(ev);
    if (ev.type === 'delta') text += ev.text;
  }
  return {
    events,
    text,
    end: events.find((e) => e.type === 'end'),
    tools: events.filter((e) => e.type === 'tool'),
  };
}

let passed = 0;
let total = 0;
function check(name, ok, detail = '') {
  total++;
  if (ok) passed++;
  console.log(ok ? 'PASS' : 'FAIL', '|', name, detail ? `| ${detail}` : '');
}

// ১. স্বাভাবিক, ভাঙা arguments জোড়া লাগে
{
  const r = await run({
    open: scripted([
      toolEvents('get_delivery_estimate', { city: 'Dhaka' }),
      textEvents('Delivery takes 1-2 days.'),
    ]),
  });
  check(
    'স্বাভাবিক: tool চলল, final',
    r.end?.stopReason === 'final' && r.tools.length === 1 && r.tools[0].ok === true && r.text.includes('1-2'),
    `tool ok=${r.tools[0]?.ok}`
  );
  check('step খবর এসেছে', r.events.filter((e) => e.type === 'step').length === 2);
}

// ২. বারবার একই কাজ
{
  const r = await run({
    open: scripted([toolEvents('get_delivery_estimate', { city: 'Sylhet' })]),
  });
  check('repeated_call', r.end?.stopReason === 'repeated_call' && r.end.stats.toolCalls === 1);
  check('শেষ-উত্তর streamed', r.text.includes('WRAP-UP') && r.events.some((e) => e.type === 'stop'));
  check('ক্যাশ চিহ্ন', r.tools.some((t) => t.cached === true));
}

// ৩. ধাপের সীমা
{
  const r = await run({
    config: { ...agentConfig, maxSteps: 2 },
    open: scripted([
      toolEvents('get_delivery_estimate', { city: 'A' }, 'c1'),
      toolEvents('get_delivery_estimate', { city: 'B' }, 'c2'),
      toolEvents('get_delivery_estimate', { city: 'C' }, 'c3'),
    ]),
  });
  check('max_steps + শেষ-উত্তর', r.end?.stopReason === 'max_steps' && r.text.includes('WRAP-UP') && r.end.stats.steps === 2);
}

// ৪. token সীমা (অনুমান দিয়ে)
{
  const r = await run({
    config: { ...agentConfig, maxTotalTokens: 50 },
    open: scripted([
      toolEvents('get_delivery_estimate', { city: 'A' }, 'c1'),
      toolEvents('get_delivery_estimate', { city: 'B' }, 'c2'),
    ]),
  });
  check('budget_tokens', r.end?.stopReason === 'budget_tokens' && r.end.stats.steps === 1 && r.end.stats.tokensEstimated === true);
}

// ৫. স্ট্রিমে usage এলে সেটাই গোনা হয়
{
  const r = await run({
    open: scripted([
      [
        { choices: [{ delta: { content: 'Hi' } }] },
        { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } },
        '[DONE]',
      ],
    ]),
  });
  check('usage থেকে সঠিক token', r.end?.stats.tokens === 15 && r.end.stats.tokensEstimated === false, `tokens=${r.end?.stats.tokens}`);
}

// ৬. সময়ের সীমা
{
  const t0 = Date.now();
  const r = await run({ config: { ...agentConfig, maxMs: 300 }, open: hangOpen });
  check('timeout + শেষ-উত্তর', r.end?.stopReason === 'timeout' && r.text.includes('WRAP-UP'), `${Date.now() - t0}ms`);
}

// ৭. বাইরে থেকে বাতিল: শেষ-উত্তর নেই
{
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 100);
  const r = await run({ open: hangOpen, signal: controller.signal });
  check('aborted: শেষ-উত্তর নেই', r.end?.stopReason === 'aborted' && !r.text.includes('WRAP-UP'));
}

// ৮. অনুমোদনহীন ও অজানা tool
{
  const r = await run({
    open: scripted([
      toolEvents('delete_everything', {}, 'c1'),
      toolEvents('get_order_status', { order_id: 'ORD-1001' }, 'c2'),
      textEvents('Sorry, I cannot do that.'),
    ]),
  });
  check('অজানা/অনুমোদনহীন tool ব্যর্থ', r.tools.length === 2 && r.tools.every((t) => t.ok === false) && r.end?.stopReason === 'final');
}

console.log(`\nফল: ${passed}/${total} পাস`);