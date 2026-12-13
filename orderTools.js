import { z } from 'zod';
import { Order } from './models/order.js';
import { makeLimiter } from './rateLimit.js';

const missCounter = makeLimiter({ windowMs: 10 * 60_000, max: 5 });
const GetOrderArgs = z
  .object({ order_id: z.string().trim().regex(/^ORD-\d{4}$/) })
  .strict();

const GetMyOrdersArgs = z
  .object({ limit: z.number().int().min(1).max(10).default(5) })
  .strict();

async function getMyOrders(args, ctx) {
  const docs = await Order.find({ customerId: ctx.customerId })
    .sort({ createdAt: -1 })
    .limit(args.limit)
    .lean();

  return {
    orders: docs.map((o) => ({
      order_id: o.orderId,
      status: o.status,
      total_bdt: o.totalBdt,
      item_count: o.items.reduce((n, i) => n + i.qty, 0),
    })),
  };
}

async function getOrderStatus(args, ctx) {
  const o = await Order.findOne({
    orderId: args.order_id,
    customerId: ctx.customerId,
  }).lean();

    if (!o) {
    const m = missCounter.hit(ctx.customerId);
    if (!m.allowed) {
      console.warn('[security] repeated order lookups with no match', {
        customerId: ctx.customerId,
        misses: m.count,
      });
    }
    return { found: false };
  }

  return {
    found: true,
    order_id: o.orderId,
    status: o.status,
    items: o.items.map((i) => ({ name: i.name, qty: i.qty })),
    total_bdt: o.totalBdt,
    city: o.city,
  };
}

export const orderToolDefinitions = [
  {
    type: 'function',
    function: {
      name: 'get_my_orders',
      description:
        "List the logged-in customer's own recent orders (order id, status, total). " +
        'Use this when the customer asks about their orders without giving an order id.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'integer', description: 'How many recent orders to return (1 to 10). Default 5' },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_order_status',
      description:
        "Get the status, items and total of one of the logged-in customer's own orders, " +
        'by order id such as ORD-1001. It only works for orders that belong to the logged-in customer.',
      parameters: {
        type: 'object',
        properties: {
          order_id: { type: 'string', description: 'Order id, for example ORD-1001' },
        },
        required: ['order_id'],
        additionalProperties: false,
      },
    },
  },
];

export const orderTools = {
  get_my_orders: { schema: GetMyOrdersArgs, run: getMyOrders },
  get_order_status: { schema: GetOrderArgs, run: getOrderStatus },
};