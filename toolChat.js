import 'dotenv/config';
import { toolDefinitions, getToolDefinitions, runTool } from './tools.js';

const API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callGroq(messages,tools) {
  for (let attempt = 0; attempt <= 3; attempt++) {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL,
        messages,
        tools,
        tool_choice: 'auto',
        temperature: 0,
        max_completion_tokens: 1500,
      }),
    });

    if (res.ok) {
      const data = await res.json();
      return data.choices[0];
    }

    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await sleep(1000 * 2 ** attempt);
      continue;
    }

    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `HTTP ${res.status}`);
  }
}

export async function chatWithTools({ system, messages, maxRounds = 3, ctx = {}, tools, run = runTool}) {
  const toolList = tools ?? getToolDefinitions(ctx);
  const convo = [{ role: 'system', content: system }, ...messages];
  const toolLog = [];

  for (let round = 0; round < maxRounds; round++) {
    const choice = await callGroq(convo,toolList);
    const msg = choice.message;

    if (!msg.tool_calls?.length) {
      return { text: msg.content ?? '', toolLog };
    }

    convo.push({ role: 'assistant', tool_calls: msg.tool_calls });

    for (const call of msg.tool_calls) {
      const name = call.function.name;
      const out = await run(name, call.function.arguments,ctx);

      toolLog.push({ round: round + 1, name, args: call.function.arguments, ok: out.ok, result: out.ok ? out.data : out.error });

      convo.push({
        role: 'tool',
        tool_call_id: call.id,
        name,
        content: JSON.stringify(out.ok ? out.data : { error: out.error }),
      });
    }
  }

  return { text: 'দুঃখিত, এই মুহূর্তে উত্তর তৈরি করতে পারছি না। দয়া করে আবার চেষ্টা করুন।', toolLog, stoppedEarly: true };
}