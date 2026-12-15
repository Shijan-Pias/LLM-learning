import 'dotenv/config';

function num(name, def, { min = 1, max = Infinity } = {}) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return def;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) {
    console.warn(`[config] ${name}=${raw} অবৈধ, ডিফল্ট ${def} ব্যবহার হচ্ছে`);
    return def;
  }
  return n;
}

// chat-এ ব্যবহারকারী অপেক্ষা করছে, তাই অফলাইনের চেয়ে কড়া ডিফল্ট (আমার আন্দাজ, মেপে ঠিক করবে)
export const agentConfig = {
  maxSteps: num('AGENT_MAX_STEPS', 5, { max: 10 }),
  maxToolCalls: num('AGENT_MAX_TOOL_CALLS', 8, { max: 20 }),
  maxTotalTokens: num('AGENT_MAX_TOKENS', 30000, { min: 1000, max: 200000 }),
  maxMs: num('AGENT_MAX_MS', 45000, { min: 3000, max: 180000 }),
  maxConsecutiveErrors: 3,
  maxConcurrentPerUser: num('AGENT_MAX_CONCURRENT', 2, { max: 5 }),
};