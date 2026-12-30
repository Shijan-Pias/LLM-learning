import { z } from 'zod';
import { makeLimiter } from './rateLimit.js';
import { Product } from './models/Product.js';
import { orderToolDefinitions, orderTools } from './orderTools.js';
import { cleanField } from './sanitizeOutput.js';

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
    name: cleanField(p.name),
    color: cleanField(p.color, 20),
    price_bdt: p.priceBdt,
    sizes_in_stock: p.variants.filter((x) => x.stock > 0).map((x) => x.size),
  }));
}

const DeliveryArgs = z
  .object({
    city: z.string().trim().min(1).max(40),
    order_total_bdt: z.number().min(0).max(1000000).optional(),
  })
  .strict();

function getDeliveryEstimate(args) {
  const inDhaka = args.city.toLowerCase() === 'dhaka';
  const free = typeof args.order_total_bdt === 'number' && args.order_total_bdt > 3000;
  return {
    city: args.city,
    days: inDhaka ? '1-2' : '3-5',
    charge_bdt: free ? 0 : inDhaka ? 60 : 120,
    free_delivery: free,
    rule: 'Delivery is free for orders above 3000 BDT',
  };
}

const CalcArgs = z
  .object({
    items: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(80),
            unit_price_bdt: z.number().positive().max(100000),
            qty: z.number().int().min(1).max(20),
          })
          .strict()
      )
      .min(1)
      .max(10),
    delivery_charge_bdt: z.number().min(0).max(5000).default(0),
  })
  .strict();

function calculateTotal(args) {
  const lines = args.items.map((i) => ({
    name: i.name,
    qty: i.qty,
    unit_price_bdt: i.unit_price_bdt,
    line_total_bdt: i.unit_price_bdt * i.qty,
  }));
  const subtotal = lines.reduce((sum, l) => sum + l.line_total_bdt, 0);
  return {
    lines,
    subtotal_bdt: subtotal,
    delivery_charge_bdt: args.delivery_charge_bdt,
    total_bdt: subtotal + args.delivery_charge_bdt,
  };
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
                    query: { type: ['string', 'null'], description: 'Keyword for the design or theme, in English, e.g. "retro", "coffee", "programmer"' },
          color: { type: ['string', 'null'], description: 'Color in English, e.g. black, white, navy' },
          size: { type: ['string', 'null'], enum: ['S', 'M', 'L', 'XL', null], description: 'Only return products that have this size in stock' },
          max_price_bdt: { type: ['number', 'null'], description: 'Maximum price in Bangladeshi taka (BDT)' },
          limit: { type: ['integer', 'null'], description: 'How many results to return (1 to 10). Default 5' },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
    {
    type: 'function',
    function: {
      name: 'get_delivery_estimate',
      description:
        'Get the delivery time and charge (in BDT) for a city in Bangladesh. ' +
        'Pass order_total_bdt (the items subtotal) when you know it, because delivery is free above 3000 BDT.',
      parameters: {
        type: 'object',
        properties: {
          city: { type: 'string', description: 'City name in English, e.g. Dhaka, Sylhet, Chittagong' },
          order_total_bdt: { type: 'number', description: 'Items subtotal in BDT, if known' },
        },
        required: ['city'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculate_total',
      description:
        'Calculate exact order totals. ALWAYS use this for any price arithmetic instead of computing it yourself. ' +
        'Returns line totals, subtotal and total.',
      parameters: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            description: 'Items to buy',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                unit_price_bdt: { type: 'number' },
                qty: { type: 'integer' },
              },
              required: ['name', 'unit_price_bdt', 'qty'],
              additionalProperties: false,
            },
          },
          delivery_charge_bdt: { type: 'number', description: 'Delivery charge in BDT (0 if none or unknown)' },
        },
        required: ['items'],
        additionalProperties: false,
      },
    },
  },
];

const publicTools = {
  find_products: { schema: FindProductsArgs, run: findProducts },
  get_delivery_estimate: { schema: DeliveryArgs, run: getDeliveryEstimate },
  calculate_total: { schema: CalcArgs, run: calculateTotal },
};

const orderLimiter = makeLimiter({ windowMs: 60_000, max: 20 });

export function getToolDefinitions(ctx = {}) {
  const loggedIn = typeof ctx.customerId === 'string' && ctx.customerId.length > 0;
  return loggedIn ? [...toolDefinitions, ...orderToolDefinitions] : toolDefinitions;
}

function dropNulls(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== null));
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
        args = dropNulls(args);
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