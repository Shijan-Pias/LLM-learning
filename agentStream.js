import { getToolDefinitions, runTool } from './tools.js';
import { agentConfig } from './agentConfig.js';
import { openStream, readRound } from './toolStream.js';
import { keyOf, DUP_NOTE, SORRY, wrapUpMessages } from './agent.js';

const estimateTokens = (value) => Math.ceil(String(value).length / 3);

export async function* streamAgent({
  system,
  messages,
  task,
  ctx = {},
  signal,
  config = agentConfig,
  open = openStream,
}) {
  const cfg = config;
  const started = Date.now();
  const timeoutSignal = AbortSignal.timeout(cfg.maxMs);
  const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  const convo = [{ role: 'system', content: system }, ...messages];
  const tools = getToolDefinitions(ctx);
  const log = [];
  const seen = new Map();
  const stats = { steps: 0, toolCalls: 0, tokens: 0, tokensEstimated: false };
  let consecutiveErrors = 0;
  let wroteText = false;

  const end = (stopReason) => ({
    type: 'end',
    stopReason,
    stats: { ...stats, ms: Date.now() - started },
  });

  async function* finish(reason) {
    if (reason === 'final' || reason === 'aborted') {
      yield end(reason);
      return;
    }

    yield { type: 'stop', reason };
    if (wroteText) yield { type: 'delta', text: '\n\n' };

    try {
      const wrapTimeout = AbortSignal.timeout(20000);
      const sig = signal ? AbortSignal.any([signal, wrapTimeout]) : wrapTimeout;
      const res = await open(wrapUpMessages(task, log, reason), [], sig);

      let got = false;
      for await (const piece of readRound(res, [])) {
        got = true;
        yield { type: 'delta', text: piece };
      }
      if (!got) yield { type: 'delta', text: SORRY };
    } catch {
      if (!signal?.aborted) yield { type: 'delta', text: SORRY };
    }
    yield end(reason);
  }

  for (let step = 1; step <= cfg.maxSteps; step++) {
    if (stats.tokens >= cfg.maxTotalTokens) {
      yield* finish('budget_tokens');
      return;
    }

    stats.steps = step;
    yield { type: 'step', n: step, max: cfg.maxSteps };

    let res;
    try {
      res = await open(convo, tools, combined);
    } catch (err) {
      if (timeoutSignal.aborted) { yield* finish('timeout'); return; }
      if (signal?.aborted) { yield* finish('aborted'); return; }
      throw err;
    }

    const collected = [];
    const roundStats = {};
    let roundText = '';

    try {
      for await (const piece of readRound(res, collected, roundStats)) {
        if (!roundText && wroteText) yield { type: 'delta', text: '\n\n' };
        roundText += piece;
        yield { type: 'delta', text: piece };
      }
    } catch (err) {
      if (timeoutSignal.aborted) { yield* finish('timeout'); return; }
      if (signal?.aborted) { yield* finish('aborted'); return; }
      throw err;
    }
    if (roundText) wroteText = true;

    const u = roundStats.usage;
    if (u && u.prompt_tokens !== undefined) {
      stats.tokens += (u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0);
    } else {
      stats.tokensEstimated = true;
      const argsLen = collected.filter(Boolean).reduce((n, c) => n + c.function.arguments.length, 0);
      stats.tokens +=
        estimateTokens(JSON.stringify(convo)) +
        estimateTokens(JSON.stringify(tools)) +
        estimateTokens(roundText) +
        Math.ceil(argsLen / 3);
    }

    const calls = collected
      .filter(Boolean)
      .map((c, i) => ({ ...c, id: c.id || `call_${step}_${i}` }));

    if (calls.length === 0) {
      yield* finish('final');
      return;
    }

    convo.push({ role: 'assistant', tool_calls: calls });

    for (const call of calls) {
      const name = call.function.name;
      const raw = call.function.arguments;
      const key = keyOf(name, raw);
      const prior = seen.get(key);

      let out;
      let cached = false;

      if (prior) {
        prior.count += 1;
        if (prior.count >= 3) {
          log.push({ name, args: raw, ok: false, result: 'repeated 3 times' });
          yield* finish('repeated_call');
          return;
        }
        cached = true;
        out = prior.out.ok
          ? { ok: true, data: { note: DUP_NOTE, previous_result: prior.out.data } }
          : { ok: false, error: `${prior.out.error} (${DUP_NOTE})` };
      } else {
        if (stats.toolCalls >= cfg.maxToolCalls) {
          yield* finish('max_tool_calls');
          return;
        }
        stats.toolCalls += 1;
        out = await runTool(name, raw, ctx);
        seen.set(key, { count: 1, out });
      }

      consecutiveErrors = out.ok ? 0 : consecutiveErrors + 1;
      log.push({ name, args: raw, ok: out.ok, result: out.ok ? out.data : out.error });

      yield { type: 'tool', step, name, ok: out.ok, cached };

      convo.push({
        role: 'tool',
        tool_call_id: call.id,
        name,
        content: JSON.stringify(out.ok ? out.data : { error: out.error }),
      });

      if (consecutiveErrors >= cfg.maxConsecutiveErrors) {
        yield* finish('too_many_errors');
        return;
      }
    }
  }

  yield* finish('max_steps');
}