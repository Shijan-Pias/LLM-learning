import 'dotenv/config';
import { prepareAgentTurn, extractCitations, stripCitations, MIN_SCORE } from './rag.js';
import { streamWithTools } from './toolStream.js';
import express from 'express';
import { retrieve } from './retrieve.js';
import { embedTexts } from './embed.js';
import { chat, LLMError,chatStream } from './llm.js';
import { STORE_SYSTEM_PROMPT,FEW_SHOT } from './prompts.js';
import { classifyMessage } from './classify.js';
import { randomUUID } from 'node:crypto';
import { connectDB } from './db.js';
import { getHistory, appendMessages } from './conversations.js';
import { trimHistory } from './history.js';
import { adminRouter } from './adminRoutes.js';
import { IngestError } from './ingestText.js';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveSessionId(incoming) {
  return typeof incoming === 'string' && UUID_RE.test(incoming) ? incoming : randomUUID();
}

const app = express();
app.use(express.static('public'));
app.use(express.json({ limit: '10kb' }));



app.get('/health', (req, res) => {
  res.json({ ok: true });
});

app.post('/chat', async (req, res, next) => {
  try {
    const { message, sessionId: incomingId } = req.body ?? {};

    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'message is required (non-empty text)' });
    }
    if (message.length > 1000) {
      return res.status(400).json({ error: 'message is too long (max 1000 characters)' });
    }

    const isValidId =
      typeof incomingId === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(incomingId);
    const sessionId = isValidId ? incomingId : randomUUID();

    const history = await getHistory(sessionId);
    const userMsg = { role: 'user', content: message.trim() };

    const { text, usage } = await chat({
      system: STORE_SYSTEM_PROMPT,
      messages: [...FEW_SHOT, ...trimHistory(history, 12), userMsg],
    });

    if (!text.trim()) {
      return res.status(502).json({ error: 'Empty reply from AI, please try again' });
    }

    await appendMessages(sessionId, [userMsg, { role: 'assistant', content: text }]);

    res.json({ reply: text, sessionId, usage });
  } catch (err) {
    next(err);
  }
});

app.post('/chat/stream', async (req, res) => {
  const { message, sessionId: incomingId } = req.body ?? {};

  // stream শুরুর আগে যাচাই (এখানে সাধারণ JSON error দেওয়া যায়)
  if (typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'message is required (non-empty text)' });
  }
  if (message.length > 1000) {
    return res.status(400).json({ error: 'message is too long (max 1000 characters)' });
  }

  const sessionId = resolveSessionId(incomingId);

  // ব্যবহারকারী চলে গেলে AI-কে থামানো
  const controller = new AbortController();
  res.on('close', () => controller.abort());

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

    for await (const ev of streamWithTools({
      system: prep.system,
      messages: prep.messages,
      signal: controller.signal,
    })) {
      if (ev.type === 'delta') {
        full += ev.text;
        send({ delta: ev.text });
      } else if (ev.type === 'tool') {
        toolCount++;
        send({ tool: { name: ev.name, ok: ev.ok, round: ev.round } });
      }
    }

    if (!full.trim()) {
      send({ error: 'Empty reply from AI, please try again' });
      return res.end();
    }

    const cited = extractCitations(full, prep.chunks.length);
    console.log(`turn: chunks=${prep.chunks.length}, tools=${toolCount}, cited=${cited.length}`);

    await appendMessages(sessionId, [
      userMsg,
      { role: 'assistant', content: stripCitations(full) },
    ]);

    send({ done: true, sessionId, cited });
    res.end();
  } catch (err) {
    if (controller.signal.aborted) return; // ব্যবহারকারী নিজেই চলে গেছে
    console.error('Stream error:', err.name, err.status, err.message);
    send({ error: 'AI service error' });
    res.end();
  }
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

app.post('/classify', async (req, res, next) => {
  try {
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

app.use('/admin', adminRouter);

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

const PORT = process.env.PORT || 3000;
console.log('RAG min score:', MIN_SCORE, MIN_SCORE === 0 ? '(সতর্কতা: সীমা বন্ধ)' : '');
await connectDB();

console.log('Loading embedding model...');
await embedTexts(['warm up'], 'query');
console.log('Embedding model ready');

app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));