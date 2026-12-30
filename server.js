import 'dotenv/config';
import express from 'express';
import { LLMError } from './llm.js';
import { connectDB } from './db.js';
import { getHistory, appendMessages, ownedSessionId } from './conversations.js';
import { prepareAgentTurn, extractCitations, stripCitations, MIN_SCORE } from './rag.js';
import { streamAgent } from './agentStream.js';
import { agentConfig } from './agentConfig.js';
import { classifyMessage } from './classify.js';
import { retrieve } from './retrieve.js';
import { embedTexts } from './embed.js';
import { adminRouter } from './adminRoutes.js';
import { IngestError } from './ingestText.js';
import { verifyToken, signToken } from './auth.js';
import { makeLimiter } from './rateLimit.js';
import { confirmAction, rejectAction } from './actions.js';
import { sanitizeAnswer } from './sanitizeOutput.js';
import { logSecurity } from './security.js';

const app = express();
app.use(express.json({ limit: '10kb' }));
app.use(express.static('public'));

// ---------- সাহায্যকারী ----------

const chatLimiter = makeLimiter({ windowMs: 60_000, max: 20 });
const classifyLimiter = makeLimiter({ windowMs: 60_000, max: 20 });
const actionLimiter = makeLimiter({ windowMs: 60_000, max: 20 });

// একজনের একসাথে-চলা কাজের সীমা (denial of wallet ঠেকাতে)
const activeRuns = new Map();

function acquireRun(key, max) {
  const n = activeRuns.get(key) ?? 0;
  if (n >= max) return false;
  activeRuns.set(key, n + 1);
  return true;
}

function releaseRun(key) {
  const n = (activeRuns.get(key) ?? 1) - 1;
  if (n <= 0) activeRuns.delete(key);
  else activeRuns.set(key, n);
}

// পরিচয় যাচাই: header নেই = অতিথি, header ভুয়া = invalid, ঠিক = ক্রেতা
function authenticate(req) {
  const header = req.get('authorization');
  if (!header) return { customerId: null };

  const m = /^Bearer\s+(\S+)$/i.exec(header);
  const user = m ? verifyToken(m[1]) : null;
  if (!user) return { invalid: true };

  return { customerId: user.customerId };
}

// ---------- সাধারণ route ----------

app.get('/health', (req, res) => {
  res.json({ ok: true });
});

if (process.env.NODE_ENV !== 'production') {
  app.get('/debug/search', async (req, res, next) => {
    try {
      const q = String(req.query.q ?? '').trim();
      if (!q) return res.status(400).json({ error: 'q is required' });
      if (q.length > 300) return res.status(400).json({ error: 'q is too long (max 300 characters)' });

      const results = await retrieve(q, { limit: 3 });
      res.json({ question: q, results });
    } catch (err) {
      next(err);
    }
  });
}

app.use('/admin', adminRouter);

app.post('/classify', async (req, res, next) => {
  try {
    const rl = classifyLimiter.hit(`ip:${req.ip}`);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfter));
      return res.status(429).json({ error: 'Too many requests, please slow down' });
    }

    const { message } = req.body ?? {};

    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'message is required (non-empty text)' });
    }
    if (message.length > 1000) {
      return res.status(400).json({ error: 'message is too long (max 1000 characters)' });
    }

    const result = await classifyMessage(message.trim());
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ---------- chat (streaming agent) ----------

app.post('/chat/stream', async (req, res) => {
  // ১. পরিচয় যাচাই
  const auth = authenticate(req);
  if (auth.invalid) {
    return res.status(401).json({ error: 'Invalid or expired login' });
  }
  const customerId = auth.customerId;
  const proposals = []; // tool এখানে অনুমোদনের প্রস্তাব রাখে (শুধু সার্ভার ও UI-র পথ)
  const ctx = customerId ? { customerId, proposals } : {};
  const who = customerId ? `u:${customerId}` : `ip:${req.ip}`;

  // ২. ঘোরা-সীমা
  const rl = chatLimiter.hit(who);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfter));
    return res.status(429).json({ error: 'Too many requests, please slow down' });
  }

  // ৩. ইনপুট যাচাই
  const { message, sessionId: incomingId } = req.body ?? {};
  if (typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'message is required (non-empty text)' });
  }
  if (message.length > 1000) {
    return res.status(400).json({ error: 'message is too long (max 1000 characters)' });
  }

  // ৪. session-এর মালিকানা
  let sessionId;
  try {
    sessionId = await ownedSessionId(incomingId, customerId);
  } catch (err) {
    console.error('Session error:', err.message);
    return res.status(500).json({ error: 'Internal server error' });
  }

  // ৫. একসাথে-চলা কাজের সীমা
  if (!acquireRun(who, agentConfig.maxConcurrentPerUser)) {
    return res
      .status(429)
      .json({ error: 'You already have requests in progress. Please wait for them to finish.' });
  }

  // এখান থেকে stream শুরু (এরপর আর status কোড বদলানো যায় না)
  const controller = new AbortController();
  let released = false;
  res.on('close', () => {
    controller.abort();
    if (!released) {
      released = true;
      releaseRun(who);
    }
  });

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

  try {
    const history = await getHistory(sessionId);
    const userMsg = { role: 'user', content: message.trim() };

    const prep = await prepareAgentTurn(userMsg.content, history);

    send({
      sources: prep.chunks.map((c, i) => ({
        n: i + 1,
        chunkIndex: c.chunkIndex,
        score: Number(c.score.toFixed(3)),
        snippet: c.text.slice(0, 160),
      })),
    });

    let full = '';
    let toolCount = 0;
    let endInfo = null;

    for await (const ev of streamAgent({
      system: prep.system,
      messages: prep.messages,
      task: userMsg.content,
      ctx,
      signal: controller.signal,
    })) {
      if (ev.type === 'step') {
        send({ step: { n: ev.n, max: ev.max } });
      } else if (ev.type === 'delta') {
        full += ev.text;
        send({ delta: ev.text });
      } else if (ev.type === 'tool') {
        toolCount++;
        send({ tool: { name: ev.name, ok: ev.ok, round: ev.step, cached: ev.cached } });
      } else if (ev.type === 'approval') {
        send({ approval: ev.action });
      } else if (ev.type === 'stop') {
        send({ stop: { reason: ev.reason } });
      } else if (ev.type === 'end') {
        endInfo = ev;
      }
    }

    // ব্যবহারকারী চলে গেছে: কিছুই সংরক্ষণ করি না
    if (controller.signal.aborted) return;

    if (!full.trim()) {
      send({ error: 'Empty reply from AI, please try again' });
      return res.end();
    }

        // আউটপুট পরিষ্কার: ছবি, লিঙ্ক, HTML বাদ (স্ট্রিম শেষে)
    const safe = sanitizeAnswer(full);
    if (safe.changed) {
      logSecurity('output_sanitized', { user: customerId ?? 'guest', found: safe.found });
      send({ replace: safe.text });
    }

    const cited = extractCitations(safe.text, prep.chunks.length);
    const st = endInfo?.stats ?? {};
    console.log(
      `turn: user=${customerId ?? 'guest'}, steps=${st.steps}, tools=${toolCount}, ` +
        `approvals=${proposals.length}, tokens=${st.tokens}${st.tokensEstimated ? '(est)' : ''}, ` +
        `stop=${endInfo?.stopReason}, sanitized=${safe.changed}, ${st.ms}ms`
    );

    await appendMessages(
      sessionId,
      [userMsg, { role: 'assistant', content: stripCitations(safe.text) }],
      customerId
    );

    send({ done: true, sessionId, cited, stopReason: endInfo?.stopReason ?? 'final' });
    
    res.end();
  } catch (err) {
    if (controller.signal.aborted) return;
    console.error('Stream error:', err.name, err.status, err.message);
    send({ error: 'AI service error' });
    res.end();
  }
});

// ---------- অনুমোদন (বোতাম চাপলে এখানে আসে, AI-র কোনো পথ নেই) ----------

const ACTION_HTTP = {
  not_found: 404,
  expired: 410,
  in_progress: 409,
  rejected: 409,
  done: 409,
  failed: 409,
};

function actionCustomer(req, res) {
  const auth = authenticate(req);
  if (auth.invalid || !auth.customerId) {
    res.status(401).json({ error: 'Login required' });
    return null;
  }
  const rl = actionLimiter.hit(`act:${auth.customerId}`);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfter));
    res.status(429).json({ error: 'Too many requests, please slow down' });
    return null;
  }
  return auth.customerId;
}

app.post('/actions/:id/confirm', async (req, res, next) => {
  try {
    const customerId = actionCustomer(req, res);
    if (!customerId) return;

    const out = await confirmAction(customerId, req.params.id);
    if (out.ok) return res.json(out);
    return res
      .status(ACTION_HTTP[out.code] ?? 400)
      .json({ ok: false, code: out.code, message: out.message });
  } catch (err) {
    next(err);
  }
});

app.post('/actions/:id/reject', async (req, res, next) => {
  try {
    const customerId = actionCustomer(req, res);
    if (!customerId) return;

    const out = await rejectAction(customerId, req.params.id);
    if (out.ok) return res.json(out);
    return res.status(ACTION_HTTP[out.code] ?? 400).json({ ok: false, code: out.code });
  } catch (err) {
    next(err);
  }
});

// ---------- ডেমো লগইন (শুধু লোকাল পরীক্ষার জন্য, ডিফল্টে বন্ধ) ----------

if (process.env.NODE_ENV !== 'production' && process.env.ALLOW_DEV_LOGIN === '1') {
  const DEMO_CUSTOMERS = new Set(['cust_001', 'cust_002', 'cust_003']);

  app.post('/chat/dev-login', (req, res) => {
    const id = String(req.body?.customerId ?? '');
    if (!DEMO_CUSTOMERS.has(id)) {
      return res.status(400).json({ error: 'Unknown demo customer' });
    }
    res.json({ token: signToken(id, 3600), customerId: id });
  });

  console.log('⚠️  DEV LOGIN চালু (শুধু লোকাল পরীক্ষার জন্য, আসল সাইটে কখনও না)');
}

// ---------- error handler (সবসময় সবার শেষে) ----------

app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'File too large (max 200 KB)' });
  }
  if (err.code === 'LIMIT_UNEXPECTED_FILE') {
    return res.status(400).json({ error: 'Unexpected file field. Use the field name "file"' });
  }
  if (err instanceof IngestError) {
    return res.status(400).json({ error: err.message });
  }

  console.error('Error:', err.name, err.status, err.message);

  if (err instanceof LLMError) {
    const status = err.status === 429 ? 429 : 502;
    return res.status(status).json({
      error: status === 429 ? 'Too many requests, please try again shortly' : 'AI service error',
    });
  }
  res.status(500).json({ error: 'Internal server error' });
});

// ---------- চালু ----------

const PORT = process.env.PORT || 3000;

console.log('RAG min score:', MIN_SCORE, MIN_SCORE === 0 ? '(সতর্কতা: সীমা বন্ধ)' : '');
console.log('Agent budget:', JSON.stringify(agentConfig));

await connectDB();

console.log('Loading embedding model...');
await embedTexts(['warm up'], 'query');
console.log('Embedding model ready');

app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));