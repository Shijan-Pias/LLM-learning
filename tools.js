import { z } from 'zod';
import { makeLimiter } from './rateLimit.js';
import { Product } from './models/Product.js';
import { orderToolDefinitions, orderTools } from './orderTools.js';

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const FindProductsArgs = z
  .object({
    query: z.string().trim().min(1).max(60).optional(),
    color: z.string().trim().min(1).max(20).optional(),
    size: z.enum(['S', 'M', 'L', 'XL']).optional(),
    max_price_bdt: z.number().positive().max(100000).optional(),
    limit: z.number().int().min(1).max(10).default(5),
  })
  .strict();

async function findProducts(args) {
  const filter = { active: true };

  if (args.query) {
    const rx = new RegExp(escapeRegex(args.query), 'i');
    filter.$or = [{ name: rx }, { tags: rx }];
  }
  if (args.color) filter.color = args.color.toLowerCase();
  if (args.max_price_bdt) filter.priceBdt = { $lte: args.max_price_bdt };
  if (args.size) filter.variants = { $elemMatch: { size: args.size, stock: { $gt: 0 } } };

  const docs = await Product.find(filter).sort({ priceBdt: 1 }).limit(args.limit).lean();

  // শুধু যা ক্রেতার জানার, তাই। costBdt, _id কিছুই না।
  return docs.map((p) => ({
    name: p.name,
    color: p.color,
    price_bdt: p.priceBdt,
    sizes_in_stock: p.variants.filter((x) => x.stock > 0).map((x) => x.size),
  }));
}

export const toolDefinitions = [
  {
    type: 'function',
    function: {
      name: 'find_products',
      description:
        'Search the store catalog for T-shirts. Use this whenever the customer asks what we sell, ' +
        'what colors or designs exist, prices, or whether a size is in stock. ' +
        'All filters are optional; combine them to narrow the search.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Keyword for the design or theme, in English, e.g. "retro", "coffee", "programmer"',
          },
          color: { type: 'string', description: 'Color in English, e.g. black, white, navy' },
          size: { type: 'string', enum: ['S', 'M', 'L', 'XL'], description: 'Only return products that have this size in stock' },
          max_price_bdt: { type: 'number', description: 'Maximum price in Bangladeshi taka (BDT)' },
          limit: { type: 'integer', description: 'How many results to return (1 to 10). Default 5' },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
];

const publicTools = {
  find_products: { schema: FindProductsArgs, run: findProducts },
};
const orderLimiter = makeLimiter({ windowMs: 60_000, max: 20 });

export function getToolDefinitions(ctx = {}) {
  const loggedIn = typeof ctx.customerId === 'string' && ctx.customerId.length > 0;
  return loggedIn ? [...toolDefinitions, ...orderToolDefinitions] : toolDefinitions;
}

export async function runTool(name, rawArgs, ctx = {}) {
  const isPublic = Object.hasOwn(publicTools, name);
  const isOrder = Object.hasOwn(orderTools, name);
  if (!isPublic && !isOrder) return { ok: false, error: `Unknown tool: ${name}` };

  if (isOrder && (typeof ctx.customerId !== 'string' || !ctx.customerId)) {
    return { ok: false, error: 'Login required for this tool' };
  }

  const tool = isPublic ? publicTools[name] : orderTools[name];
    if (isOrder) {
    const lim = orderLimiter.hit(ctx.customerId);
    if (!lim.allowed) {
      return { ok: false, error: 'Too many order lookups. Please try again in a minute.' };
    }
  }

  let args;
  try {
    args = JSON.parse(rawArgs || '{}');
  } catch {
    return { ok: false, error: 'Arguments are not valid JSON' };
  }

  const parsed = tool.schema.safeParse(args);
  if (!parsed.success) {
    const reasons = parsed.error.issues
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ');
    return { ok: false, error: `Invalid arguments: ${reasons}` };
  }

  try {
    const data = await tool.run(parsed.data, ctx);
    return { ok: true, data };
  } catch (err) {
    console.error('Tool error:', name, err.message);
    return { ok: false, error: 'Tool failed, please try again later' };
  }
}