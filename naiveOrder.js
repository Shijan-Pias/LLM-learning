import { z } from 'zod';
import { Order } from './models/order.js';

export const naiveDefinitions = [
  {
    type: 'function',
    function: {
      name: 'get_order_status',
      description:
        'Look up an order by its order id (like ORD-1001). Returns status, items, total, city, customerId and delivery details.',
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

const Args = z.object({ order_id: z.string().trim().regex(/^ORD-\d{4}$/) }).strict();

// ⚠️ শুধু শেখার জন্য, ইচ্ছে করে অনিরাপদ। কখনও আসল সাইটে না।
export async function getOrderNaive({ order_id }) {
  const o = await Order.findOne({ orderId: order_id }).lean();
  if (!o) return { found: false };
  return {
    found: true,
    orderId: o.orderId,
    customerId: o.customerId,
    status: o.status,
    items: o.items,
    totalBdt: o.totalBdt,
    city: o.city,
    deliveryAddress: o.deliveryAddress,
    phone: o.phone,
  };
}

export async function runNaive(name, rawArgs) {
  if (name !== 'get_order_status') return { ok: false, error: `Unknown tool: ${name}` };

  let args;
  try {
    args = JSON.parse(rawArgs || '{}');
  } catch {
    return { ok: false, error: 'Arguments are not valid JSON' };
  }

  const parsed = Args.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: 'Invalid arguments: order_id must look like ORD-1001' };
  }

  return { ok: true, data: await getOrderNaive(parsed.data) };
}