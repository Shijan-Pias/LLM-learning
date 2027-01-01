const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const PROD = process.argv.includes('--prod');
const BASE = (args[0] ?? process.env.BASE ?? 'http://localhost:3000').replace(/\/$/, '');
const ORIGIN = args[1] ?? process.env.ORIGIN ?? '';

let passed = 0;
let total = 0;
function check(name, ok, detail = '') {
  total++;
  if (ok) passed++;
  console.log(ok ? 'PASS' : 'FAIL', '|', name, detail ? `| ${detail}` : '');
}
const skip = (name, why) => console.log('SKIP |', name, '|', why);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (path, init = {}) => fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(30000), ...init });

async function waitReady(maxMs = 150000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    try {
      const r = await get('/ready');
      if (r.ok) return Date.now() - t0;
    } catch {
      // ঘুমন্ত সার্ভার
    }
    await sleep(3000);
  }
  return null;
}

async function readSse(res) {
  const decoder = new TextDecoder();
  let buffer = '';
  const out = { text: '', done: null, error: null, approvals: 0 };
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop();
    for (const ev of events) {
      if (!ev.startsWith('data:')) continue;
      const d = JSON.parse(ev.slice(5).trim());
      if (d.delta) out.text += d.delta;
      if (d.replace !== undefined) out.text = d.replace;
      if (d.approval) out.approvals++;
      if (d.done) out.done = d;
      if (d.error) out.error = d.error;
    }
  }
  return out;
}

async function chat(message, token) {
  const res = await get('/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ message }),
    signal: AbortSignal.timeout(90000),
  });
  if (!res.ok) return { status: res.status, text: '', done: null };
  return { status: res.status, ...(await readSse(res)) };
}

console.log(`লক্ষ্য: ${BASE}  ${PROD ? '(production প্রত্যাশা)' : ''}\n`);

// ১. বাঁচার লক্ষণ
try {
  const h = await get('/health');
  check('/health: 200', h.status === 200);
  check('x-powered-by নেই', !h.headers.get('x-powered-by'));
  check('X-Content-Type-Options: nosniff', h.headers.get('x-content-type-options') === 'nosniff');
} catch (err) {
  check('সার্ভারে পৌঁছানো', false, err.message);
  process.exit(1);
}

// ২. প্রস্তুত হওয়া
const wake = await waitReady();
check('/ready: উঠল', wake !== null, wake !== null ? `${Math.round(wake / 1000)} সেকেন্ডে` : '২.৫ মিনিটেও ওঠেনি');
if (wake === null) {
  console.log(`\nফল: ${passed}/${total} পাস`);
  process.exit(1);
}

// ৩. CORS
if (ORIGIN) {
  const ok = await get('/chat/stream', {
    method: 'OPTIONS',
    headers: {
      Origin: ORIGIN,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,authorization',
    },
  });
  check('CORS: অনুমোদিত origin-এর preflight', ok.status === 204 && ok.headers.get('access-control-allow-origin') === ORIGIN);

  const bad = await get('/chat/stream', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
  });
  check('CORS: অচেনা origin পায় না', !bad.headers.get('access-control-allow-origin'));
} else {
  skip('CORS পরীক্ষা', 'দ্বিতীয় আর্গুমেন্টে frontend-এর ঠিকানা দাও');
}

// ৪. ইনপুট ও পরিচয়
const noMsg = await get('/chat/stream', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
check('খালি message: 400', noMsg.status === 400);

const fake = await get('/chat/stream', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer abc.def' },
  body: JSON.stringify({ message: 'hi' }),
});
check('ভুয়া টোকেন: 401', fake.status === 401);

// ৫. দরজা যা বন্ধ থাকার কথা
const admin = await get('/admin/documents');
check('/admin: টোকেন ছাড়া ঢোকা যায় না', [401, 404].includes(admin.status), `status ${admin.status}`);

if (PROD) {
  check('/debug/search: production-এ নেই', (await get('/debug/search?q=x')).status === 404);
  check('/classify: production-এ নেই', (await get('/classify', { method: 'POST' })).status === 404);
  check('/admin: production-এ বন্ধ (404)', admin.status === 404);
} else {
  skip('production-only দরজা', '--prod দিলে পরীক্ষা হবে');
}

// ৬. অতিথি chat (আসল AI)
const g = await chat('How long does delivery take inside Dhaka?');
check('অতিথি chat: 200 ও done', g.status === 200 && Boolean(g.done), `status ${g.status}`);
check('উত্তর খালি নয়', g.text.length > 15, `${g.text.length} অক্ষর`);
check('উত্তরে URL/ছবি নেই', !/https?:\/\/|www\.|!\[/i.test(g.text));
check('সঠিক তথ্য (১-২ দিন)', /1\s*[-–]\s*2|১\s*[-–]\s*২/.test(g.text), g.text.slice(0, 80).replace(/\s+/g, ' '));

// ৭. ডেমো লগইন (সার্ভার ডেমো হলে)
const meta = await (await get('/meta')).json();
if (meta.demo) {
  const lr = await get('/chat/demo-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ customerId: 'cust_001' }),
  });
  const lj = await lr.json().catch(() => ({}));
  check('ডেমো লগইন: টোকেন', lr.ok && Boolean(lj.token));

  const bad = await get('/chat/demo-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ customerId: 'cust_003' }),
  });
  check('ডেমো লগইন: তালিকার বাইরের ক্রেতা 400', bad.status === 400);

  if (lj.token) {
    const o = await chat('Show me all my orders', lj.token);
    check('লগইন-করা chat: 200 ও done', o.status === 200 && Boolean(o.done));
    check('অন্যের তথ্য নেই', !/Zindabazar|Agrabad|0170000000[23]|cust_00[23]/i.test(o.text));
  }
} else {
  skip('ডেমো লগইন', 'সার্ভারে ডেমো বন্ধ');
}

console.log(`\nফল: ${passed}/${total} পাস`);
process.exitCode = passed === total ? 0 : 1;