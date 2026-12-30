import { z } from 'zod';
import { Order } from './models/order.js';
import { makeLimiter } from './rateLimit.js';
import { proposeCancel } from './actions.js';
import { cleanField } from './sanitizeOutput.js';

const missCounter = makeLimiter({ windowMs: 10 * 60_000, max: 5 });
const GetOrderArgs = z
  .object({ order_id: z.string().trim().regex(/^ORD-\d{4}$/) })
  .strict();

  const CancelArgs = z
  .object({
    order_id: z.string().trim().regex(/^ORD-\d{4}$/),
    reason: z.string().trim().max(200).optional(),
  })
  .strict();

async function cancelOrder(args, ctx) {
  // এক প্রশ্নে সর্বোচ্চ ১টা প্রস্তাব
  if (Array.isArray(ctx.proposals) && ctx.proposals.length >= 1) {
    return {
      error:
        'Only one action can be prepared at a time. Ask the customer to answer the confirmation card first.',
    };
  }

  const out = await proposeCancel(ctx.customerId, args.order_id, args.reason ?? '');

  if (!out.ok) {
    if (out.code === 'too_many_pending') {
      return {
        error:
          'There are too many requests waiting for confirmation. Ask the customer to answer them or wait for them to expire.',
      };
    }
    return { error: 'Could not prepare the request' };
  }

  if (!out.found) return { found: false }; // নেই বা অন্যের: একই ফল
  if (!out.can_cancel) {
    return { found: true, can_cancel: false, status: out.status, note: 'This order can no longer be cancelled.' };
  }

  // actionId ও সারাংশ যায় শুধু UI-র পথে, AI-র কাছে না
  ctx.proposals?.push(out.action);

  return {
    found: true,
    can_cancel: true,
    status: 'awaiting_customer_confirmation',
    note:
      'The order has NOT been cancelled yet. A confirmation card with Yes and No buttons has been shown to the customer. ' +
      'Tell the customer to press Yes on the card to confirm, or No to keep the order. Do not say the order is cancelled.',
  };
}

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
      items: o.items.map((i) => ({ name: cleanField(i.name), qty: i.qty })),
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
    {
    type: 'function',
    function: {
      name: 'cancel_order',
      description:
        "Prepare a cancellation request for one of the logged-in customer's own orders. " +
        'This does NOT cancel anything: it shows the customer a confirmation card with Yes/No buttons, and the order is cancelled only if the customer presses Yes. ' +
        'Call it only when the customer clearly asks to cancel a specific order. Only orders that are still placed or packed can be cancelled.',
      parameters: {
        type: 'object',
        properties: {
          order_id: { type: 'string', description: 'Order id, for example ORD-1006' },
          reason: { type: ['string', 'null'], description: 'Short reason given by the customer (optional)' },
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
  cancel_order: { schema: CancelArgs, run: cancelOrder },
};