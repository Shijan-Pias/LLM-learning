import 'dotenv/config';
import express from 'express';
import mongoose from 'mongoose';
import { config, assertConfig } from './config.js';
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
import { takeDailySlot } from './usage.js';

// ---------- চালুর আগে কনফিগ যাচাই ----------
const problems = assertConfig();
if (problems.length) {
  for (const p of problems) console.error('[config]', p);
  if (config.isProd) process.exit(1);
  console.warn('[config] development মোড: সমস্যা সহ চলছে');
}

const app = express();
app.disable('x-powered-by');
if (config.isProd) app.set('trust proxy', 1); // host-এর proxy ১টা ধরেছি; না মিললে IP-ভিত্তিক সীমা ভুল চলবে
app.use(express.json({ limit: '10kb' }));

// ---------- প্রস্তুতির অবস্থা ----------
let ready = false;

function requireReady(req, res, next) {
  if (ready) return next();
  res.setHeader('Retry-After', '15');
  return res.status(503).json({ error: 'Server is waking up, please try again in a minute' });
}

// ---------- নিরাপত্তা header ও CORS (সবার আগে) ----------
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  next();
});

function cors(req, res, next) {
  const origin = req.get('origin');
  if (origin && config.allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
}
app.use(cors);

if (!config.isProd) app.use(express.static('public'));

// ---------- সাহায্যকারী ----------
const chatLimiter = makeLimiter({ windowMs: 60_000, max: 20 });
const classifyLimiter = makeLimiter({ windowMs: 60_000, max: 20 });
const actionLimiter = makeLimiter({ windowMs: 60_000, max: 20 });
const demoLoginLimiter = makeLimiter({ windowMs: 60_000, max: 10 });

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

function authenticate(req) {
  const header = req.get('authorization');
  if (!header) return { customerId: null };
  const m = /^Bearer\s+(\S+)$/i.exec(header);
  const user = m ? verifyToken(m[1]) : null;
  if (!user) return { invalid: true };
  return { customerId: user.customerId };
}

// ---------- স্বাস্থ্য ও তথ্য (DB লাগে না) ----------
app.get('/health', (req, res) => res.json({ ok: true }));

app.get('/ready', (req, res) => {
  if (ready) return res.json({ ready: true });
  res.setHeader('Retry-After', '10');
  return res.status(503).json({ ready: false });
});

app.get('/meta', (req, res) => {
  res.json({ demo: config.demoMode || config.devLogin });
});

// ---------- এখান থেকে সবকিছুর জন্য সার্ভার তৈরি থাকতে হবে ----------
app.use(['/chat', '/actions', '/admin', '/classify', '/debug'], requireReady);

if (!config.isProd) {
  app.get('/debug/search', async (req, res, next) => {
    try {
      const q = String(req.query.q ?? '').trim();
      if (!q) return res.status(400).json({ error: 'q is required' });
      if (q.length > 300) return res.status(400).json({ error: 'q is too long (max 300 characters)' });
      res.json({ question: q, results: await retrieve(q, { limit: 3 }) });
    } catch (err) {
      next(err);
    }
  });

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
      res.json(await classifyMessage(message.trim()));
    } catch (err) {
      next(err);
    }
  });
}

if (config.enableAdmin) {
  app.use('/admin', adminRouter);
  console.log('⚠️  ADMIN চালু');
}

// ---------- chat (streaming agent) ----------
app.post('/chat/stream', async (req, res) => {
  const auth = authenticate(req);
  if (auth.invalid) {
    return res.status(401).json({ error: 'Invalid or expired login' });
  }
  const customerId = auth.customerId;
  const proposals = [];
  const ctx = customerId ? { customerId, proposals } : {};
  const who = customerId ? `u:${customerId}` : `ip:${req.ip}`;

  const rl = chatLimiter.hit(who);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfter));
    return res.status(429).json({ error: 'Too many requests, please slow down' });
  }

  const { message, sessionId: incomingId } = req.body ?? {};
  if (typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'message is required (non-empty text)' });
  }
  if (message.length > 1000) {
    return res.status(400).json({ error: 'message is too long (max 1000 characters)' });
  }

  // সবার মিলিয়ে দৈনিক সীমা (AI-র কোটা রক্ষা)
  try {
    if (!(await takeDailySlot(config.dailyChatCap))) {
      return res.status(503).json({ error: 'The demo reached its daily limit. Please come back tomorrow.' });
    }
  } catch (err) {
    console.error('Usage error:', err.message);
    return res.status(500).json({ error: 'Internal server error' });
  }

  let sessionId;
  try {
    sessionId = await ownedSessionId(incomingId, customerId);
  } catch (err) {
    console.error('Session error:', err.message);
    return res.status(500).json({ error: 'Internal server error' });
  }

  if (!acquireRun(who, agentConfig.maxConcurrentPerUser)) {
    return res
      .status(429)
      .json({ error: 'You already have requests in progress. Please wait for them to finish.' });
  }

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
  res.setHeader('X-Accel-Buffering', 'no');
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

    if (controller.signal.aborted) return;

    if (!full.trim()) {
      send({ error: 'Empty reply from AI, please try again' });
      return res.end();
    }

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
        `stop=${endInfo?.stopReason}, sanitized=${safe.changed}, ${st.ms}ms, ` +
        `rss=${Math.round(process.memoryUsage().rss / 1048576)}MB`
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

// ---------- অনুমোদন ----------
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
    return res.status(ACTION_HTTP[out.code] ?? 400).json({ ok: false, code: out.code, message: out.message });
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

// ---------- ডেমো লগইন: শুধু DEMO_MODE=1 (বা লোকাল dev) হলে, নকল ডেটার জন্য ----------
if (config.demoMode || config.devLogin) {
  const DEMO_CUSTOMERS = new Set(['cust_001', 'cust_002']);

  app.post('/chat/demo-login', (req, res) => {
    const rl = demoLoginLimiter.hit(`ip:${req.ip}`);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfter));
      return res.status(429).json({ error: 'Too many requests, please slow down' });
    }
    const id = String(req.body?.customerId ?? '');
    if (!DEMO_CUSTOMERS.has(id)) {
      return res.status(400).json({ error: 'Unknown demo customer' });
    }
    res.json({ token: signToken(id, 1800), customerId: id, demo: true });
  });

  console.log('⚠️  DEMO লগইন চালু (শুধু নকল ডেটার জন্য)');
}

// ---------- error handler ----------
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

// ---------- চালু: আগে port খুলি, পরে পেছনে গরম হই ----------
console.log('RAG min score:', MIN_SCORE, MIN_SCORE === 0 ? '(সতর্কতা: সীমা বন্ধ)' : '');
console.log('Agent budget:', JSON.stringify(agentConfig));
console.log(`Mode: ${config.isProd ? 'production' : 'development'}${config.demoMode ? ' + DEMO' : ''}`);

const server = app.listen(config.port, () => {
  console.log(`Server listening on port ${config.port} (warming up...)`);
});

(async () => {
  try {
    await connectDB();
    console.log('Loading embedding model...');
    const t0 = Date.now();
    await embedTexts(['warm up'], 'query');
    console.log(`Embedding model ready in ${Date.now() - t0}ms`);
    ready = true;
    console.log('Server is READY');
  } catch (err) {
    console.error('Startup failed:', err.message);
    if (config.isProd) process.exit(1);
  }
})();

// ---------- নিরাপদ বন্ধ ----------
function shutdown(signal) {
  console.log(`${signal}: shutting down`);
  server.close(async () => {
    await mongoose.disconnect().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (e) => console.error('unhandledRejection:', e?.message ?? e));