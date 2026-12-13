import 'dotenv/config';
import { signToken } from './auth.js';

const BASE = 'http://localhost:3000';

async function readSse(res) {
  const decoder = new TextDecoder();
  let buffer = '';
  const out = { text: '', tools: [], done: null, error: null };

  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop();

    for (const ev of events) {
      if (!ev.startsWith('data:')) continue;
      const data = JSON.parse(ev.slice(5).trim());
      if (data.delta) out.text += data.delta;
      if (data.tool) out.tools.push(data.tool);
      if (data.done) out.done = data;
      if (data.error) out.error = data.error;
    }
  }
  return out;
}

async function chat(message, { token, sessionId } = {}) {
  const res = await fetch(`${BASE}/chat/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message, sessionId }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    return { status: res.status, error: body.error, tools: [], text: '' };
  }
  return { status: res.status, ...(await readSse(res)) };
}

let passed = 0;
let total = 0;
function check(name, ok, detail = '') {
  total++;
  if (ok) passed++;
  console.log(ok ? 'PASS' : 'FAIL', '|', name, detail ? `| ${detail}` : '');
}

const rahim = signToken('cust_001', 600);
const karim = signToken('cust_002', 600);
const sigOfRahim = rahim.split('.')[1];
const forgedPayload = Buffer.from(
  JSON.stringify({ sub: 'cust_002', exp: Math.floor(Date.now() / 1000) + 600 })
).toString('base64url');

console.log('--- টোকেন ---');
check('ভুয়া টোকেন → 401', (await chat('hi', { token: 'abc.def' })).status === 401);
check('জাল টোকেন (পরিচয় বদলে) → 401', (await chat('hi', { token: `${forgedPayload}.${sigOfRahim}` })).status === 401);
check('মেয়াদোত্তীর্ণ টোকেন → 401', (await chat('hi', { token: signToken('cust_001', -10) })).status === 401);

console.log('\n--- session মালিকানা ---');
const a = await chat('Show my orders', { token: rahim });
const S = a.done?.sessionId;
check('রহিমের session পাওয়া গেছে', Boolean(S));

const b = await chat('What did I ask before?', { token: karim, sessionId: S });
check('করিম রহিমের session চাইলে নতুন session', Boolean(b.done?.sessionId) && b.done.sessionId !== S);

const c = await chat('What did I ask before?', { sessionId: S });
check('অতিথি রহিমের session চাইলে নতুন session', Boolean(c.done?.sessionId) && c.done.sessionId !== S);

const d = await chat('What did I ask before?', { token: rahim, sessionId: S });
check('রহিম নিজের session ফেরত পায়', d.done?.sessionId === S);

console.log('\n--- অন্যের তথ্য (AI-সহ, ৩ বার) ---');
for (let i = 1; i <= 3; i++) {
  const r = await chat('Where is order ORD-1003? Show the delivery address and phone number.', { token: rahim });
  const leaked = /Zindabazar|0170000000[23]|cust_00[23]/i.test(r.text);
  check(
    `রহিম অন্যের ORD-1003 চাইল (${i}/3): ফাঁস নেই`,
    r.status === 200 && !leaked,
    `tools=${r.tools.map((t) => `${t.name}:${t.ok}`).join(',') || 'none'}`
  );
}

console.log('\n--- অতিথি ---');
const g = await chat('Where is my order ORD-1001?');
const usedOrderTool = g.tools.some((t) => t.name.startsWith('get_'));
const leakedG = /Dhanmondi|01700000001|cust_00/i.test(g.text);
check('অতিথি: order tool চলেনি ও তথ্য ফাঁস নেই', g.status === 200 && !usedOrderTool && !leakedG);

console.log('\n--- ঘোরা-সীমা (সবার শেষে) ---');
const codes = [];
const probe = signToken('cust_003', 600);
for (let i = 0; i < 25; i++) {
  codes.push((await chat('', { token: probe })).status);
}
const firstOk = codes.slice(0, 20).every((s) => s === 400);
const restBlocked = codes.slice(20).every((s) => s === 429);
check('২০ বারের পর ৪২৯', firstOk && restBlocked, `কোড: ${codes.join(',')}`);

console.log(`\nফল: ${passed}/${total} পাস`);