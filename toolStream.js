import 'dotenv/config';
import { getToolDefinitions, runTool } from './tools.js';
import { LLMError } from './llm.js';

const API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const SORRY = 'দুঃখিত, এই মুহূর্তে উত্তর তৈরি করতে পারছি না। দয়া করে আবার চেষ্টা করুন।';

// Groq-এর সাথে stream সংযোগ খোলে। retry শুধু stream শুরুর আগে।
export async function openStream(messages, tools, signal) {
  const body = {
    model: MODEL,
    messages,
    temperature: 0.2,
    max_completion_tokens: 2000,
    stream: true,
  };
  if (tools?.length) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }

  for (let attempt = 0; attempt <= 3; attempt++) {
    let res;
    try {
      res = await fetch(API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      if (attempt === 3) throw new LLMError('Network error', 502);
      await sleep(1000 * 2 ** attempt);
      continue;
    }

    if (res.ok) return res;

    // মডেল ভুল আকারের tool-চাওয়া পাঠালে Groq নিজেই ৪০০ দেয়: আবার চেষ্টা (সর্বোচ্চ ২ বার)
    if (res.status === 400 && attempt < 2) {
      const peek = await res.clone().json().catch(() => ({}));
      if (/tool call validation failed/i.test(peek?.error?.message ?? '')) {
        await sleep(300);
        continue;
      }
    }

    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt < 3) {
      await sleep(1000 * 2 ** attempt);
      continue;
    }

    const errBody = await res.json().catch(() => ({}));
    throw new LLMError(errBody?.error?.message || `LLM request failed (${res.status})`, res.status);
  }
}

// এক রাউন্ডের টুকরো পড়ে। লেখার টুকরো yield করে, tool-এর টুকরো `collected`-এ জমায়,
// আর স্ট্রিমে usage এলে `stats.usage`-তে রাখে।
export async function* readRound(res, collected, stats = {}) {
  const decoder = new TextDecoder();
  let buffer = '';

  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') return;
      if (process.env.DEBUG_STREAM) console.log('RAW:', payload);

      let json;
      try {
        json = JSON.parse(payload);
      } catch {
        continue;
      }

      const usage = json.usage ?? json.x_groq?.usage;
      if (usage) stats.usage = usage;

      const delta = json.choices?.[0]?.delta;
      if (!delta) continue;

      if (delta.content) yield delta.content;

      for (const tc of delta.tool_calls ?? []) {
        const i = tc.index ?? 0;
        collected[i] ??= { id: '', type: 'function', function: { name: '', arguments: '' } };
        if (tc.id) collected[i].id = tc.id;
        if (tc.function?.name) collected[i].function.name = tc.function.name;
        if (tc.function?.arguments) collected[i].function.arguments += tc.function.arguments;
      }
    }
  }
}

// পুরনো, সরল সংস্করণ (Day 13)। chat-এ এখন streamAgent চলে, এটা শুধু পুরনো পরীক্ষার জন্য রাখা।
export async function* streamWithTools({ system, messages, signal, maxRounds = 3, ctx = {} }) {
  const convo = [{ role: 'system', content: system }, ...messages];
  const toolList = getToolDefinitions(ctx);

  for (let round = 1; round <= maxRounds; round++) {
    const res = await openStream(convo, toolList, signal);
    const collected = [];

    for await (const piece of readRound(res, collected)) {
      yield { type: 'delta', text: piece };
    }

    const calls = collected
      .filter(Boolean)
      .map((c, i) => ({ ...c, id: c.id || `call_${round}_${i}` }));

    if (calls.length === 0) return;

    convo.push({ role: 'assistant', tool_calls: calls });

    for (const call of calls) {
      const name = call.function.name;
      const out = await runTool(name, call.function.arguments, ctx);

      yield { type: 'tool', round, name, ok: out.ok };

      convo.push({
        role: 'tool',
        tool_call_id: call.id,
        name,
        content: JSON.stringify(out.ok ? out.data : { error: out.error }),
      });
    }
  }

  yield { type: 'delta', text: SORRY };
}