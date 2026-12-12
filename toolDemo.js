import 'dotenv/config';

const API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';

const tools = [
  {
    type: 'function',
    function: {
      name: 'get_delivery_estimate',
      description:
        'Get the delivery time and charge for a city in Bangladesh. ' +
        'Use this when the customer asks how long delivery takes to a specific place, or what it costs.',
      parameters: {
        type: 'object',
        properties: {
          city: {
            type: 'string',
            description: 'City name in English, for example Dhaka, Chittagong, Sylhet',
          },
        },
        required: ['city'],
      },
    },
  },
];

// আমাদের আসল ফাংশন (আজ নকল/নমুনা ডেটা)
function get_delivery_estimate({ city }) {
  const c = String(city ?? '').trim().toLowerCase();
  if (c === 'dhaka') return { city: 'Dhaka', days: '1-2', charge_bdt: 60 };
  return { city: String(city), days: '3-5', charge_bdt: 120, note: 'outside Dhaka' };
}

const toolFunctions = { get_delivery_estimate };

async function callGroq(messages) {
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
    }),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return data.choices[0];
}

const question = process.argv.slice(2).join(' ') || 'How long does delivery to Sylhet take?';

const messages = [
  {
    role: 'system',
    content:
      'You are a support assistant for a T-shirt store. ' +
      'Use the tools when you need store data. Never guess delivery times or charges.',
  },
  { role: 'user', content: question },
];

// ধাপ ১-২: AI-কে জিজ্ঞেস করো
const first = await callGroq(messages);
console.log('finish_reason:', first.finish_reason);
console.log('AI-র বার্তা:', JSON.stringify(first.message, null, 2));

if (!first.message.tool_calls?.length) {
  console.log('\nউত্তর (tool ছাড়া):', first.message.content);
  process.exit(0);
}

// AI-র "কাজ চাওয়া" বার্তাটা history-তে রাখো
messages.push({ role: 'assistant', tool_calls: first.message.tool_calls });

// ধাপ ৩: প্রতিটা চাওয়া নিজের কোডে চালাও
for (const call of first.message.tool_calls) {
  const name = call.function.name;
  let result;

  try {
    const args = JSON.parse(call.function.arguments || '{}');
    const fn = toolFunctions[name];
    result = fn ? fn(args) : { error: `Unknown tool: ${name}` };
  } catch {
    result = { error: 'Invalid arguments' };
  }

  console.log(`\nTOOL চালালাম: ${name}`, '→', result);
  messages.push({
    role: 'tool',
    tool_call_id: call.id,
    name,
    content: JSON.stringify(result),
  });
}

// ধাপ ৪: ফল দিয়ে AI-কে উত্তর লিখতে দাও
const second = await callGroq(messages);
console.log('\nচূড়ান্ত উত্তর:', second.message.content);