import { randomBytes } from 'node:crypto';
import { Order } from './models/order.js';
import { PendingAction } from './models/PendingAction.js';
import 'dotenv/config';
import { cleanField } from './sanitizeOutput.js';

export const CANCELLABLE = ['placed', 'packed'];

const DEFAULT_TTL_MS = Number(process.env.ACTION_TTL_MS) || 10 * 60 * 1000;
const ORDER_ID_RE = /^ORD-\d{4}$/;
const ACTION_ID_RE = /^[0-9a-f]{32}$/;

const isId = (v) => typeof v === 'string' && v.length > 0;

function audit(event, a) {
  console.log(`[audit] ${event} type=${a.type} action=${a.actionId.slice(0, 8)} customer=${a.customerId}`);
}

function publicAction(a) {
  return { id: a.actionId, type: a.type, summary: a.summary, expiresAt: a.expiresAt };
}

export async function proposeCancel(
  customerId,
  orderId,
  reason = '',
  { ttlMs = DEFAULT_TTL_MS, maxPending = 5 } = {}
) {
  if (!isId(customerId)) return { ok: false, code: 'login_required' };
  if (typeof orderId !== 'string' || !ORDER_ID_RE.test(orderId)) {
    return { ok: false, code: 'invalid_order_id' };
  }
  const cleanReason = String(reason ?? '').trim().slice(0, 200);

  // মালিকের শর্ত সহ: নেই বা অন্যের, দুটোর ফল এক
  const order = await Order.findOne({ orderId, customerId }).lean();
  if (!order) return { ok: true, found: false };

  if (!CANCELLABLE.includes(order.status)) {
    return { ok: true, found: true, can_cancel: false, status: order.status };
  }

  const now = new Date();

  // একই অর্ডারের জন্য খোলা প্রস্তাব থাকলে সেটাই ফেরত (বারবার স্লিপ না)
  const existing = await PendingAction.findOne({
    customerId,
    type: 'cancel_order',
    'params.orderId': orderId,
    status: 'pending',
    expiresAt: { $gt: now },
  }).lean();
  if (existing) {
    return { ok: true, found: true, can_cancel: true, action: publicAction(existing), reused: true };
  }
    const pendingCount = await PendingAction.countDocuments({
    customerId,
    status: 'pending',
    expiresAt: { $gt: now },
  });
  if (pendingCount >= maxPending) return { ok: false, code: 'too_many_pending' };

  const action = await PendingAction.create({
    actionId: randomBytes(16).toString('hex'),
    customerId,
    type: 'cancel_order',
    params: { orderId, reason: cleanReason },
    summary: {
      orderId,
      status: order.status,
            items: order.items.map((i) => ({ name: cleanField(i.name), qty: i.qty })),
      totalBdt: order.totalBdt,
      city: order.city,
    },
    expiresAt: new Date(now.getTime() + ttlMs),
  });

  audit('proposed', action);
  return { ok: true, found: true, can_cancel: true, action: publicAction(action) };
}

async function runCancel(a, now) {
  // কাজের সময় আবার যাচাই: অবস্থা ও মালিক শর্তে আছে, তাই একসাথে একটা আটমিক আপডেট
  const updated = await Order.findOneAndUpdate(
    { orderId: a.params.orderId, customerId: a.customerId, status: { $in: CANCELLABLE } },
    { $set: { status: 'cancelled', cancelledAt: now, cancelReason: a.params.reason || null } },
    { new: true }
  ).lean();

  if (!updated) return { done: false, message: 'The order can no longer be cancelled' };
  return { done: true, result: { orderId: updated.orderId, status: updated.status } };
}

const RUNNERS = { cancel_order: runCancel };

async function explainMiss(customerId, actionId) {
  const a = await PendingAction.findOne({ actionId, customerId }).lean();
  if (!a) return { ok: false, code: 'not_found' };

  if (a.status === 'done') return { ok: true, executed: false, alreadyDone: true, result: a.result };
  if (a.status === 'executing') return { ok: false, code: 'in_progress' };

  if (a.status === 'pending') {
    // 'pending' অথচ ধরা যায়নি, মানে মেয়াদ শেষ
    await PendingAction.updateOne({ actionId, status: 'pending' }, { $set: { status: 'expired' } });
    audit('expired', a);
    return { ok: false, code: 'expired' };
  }

  return { ok: false, code: a.status }; // rejected, expired, failed
}

export async function confirmAction(customerId, actionId) {
  if (!isId(customerId) || typeof actionId !== 'string' || !ACTION_ID_RE.test(actionId)) {
    return { ok: false, code: 'not_found' };
  }

  const now = new Date();

  // একসাথে "দাবি করা": শুধু pending, নিজের, মেয়াদের মধ্যে থাকলে, আর executing করে দেয়
  const claimed = await PendingAction.findOneAndUpdate(
    { actionId, customerId, status: 'pending', expiresAt: { $gt: now } },
    { $set: { status: 'executing', decidedAt: now } },
    { new: true }
  );

  if (!claimed) return explainMiss(customerId, actionId);

  audit('executing', claimed);

  try {
    const run = Object.hasOwn(RUNNERS, claimed.type) ? RUNNERS[claimed.type] : null;
    if (!run) throw new Error(`No runner for ${claimed.type}`);

    const out = await run(claimed, now);

    if (out.done) {
      await PendingAction.updateOne({ actionId }, { $set: { status: 'done', result: out.result } });
      audit('done', claimed);
      return { ok: true, executed: true, result: out.result };
    }

    await PendingAction.updateOne({ actionId }, { $set: { status: 'failed', result: { message: out.message } } });
    audit('failed', claimed);
    return { ok: false, code: 'failed', message: out.message };
  } catch (err) {
    console.error('Action error:', claimed.type, err.message);
    await PendingAction.updateOne(
      { actionId },
      { $set: { status: 'failed', result: { message: 'internal error' } } }
    );
    return { ok: false, code: 'failed', message: 'Something went wrong' };
  }
}

export async function rejectAction(customerId, actionId) {
  if (!isId(customerId) || typeof actionId !== 'string' || !ACTION_ID_RE.test(actionId)) {
    return { ok: false, code: 'not_found' };
  }

  const a = await PendingAction.findOneAndUpdate(
    { actionId, customerId, status: 'pending' },
    { $set: { status: 'rejected', decidedAt: new Date() } },
    { new: true }
  ).lean();

  if (a) {
    audit('rejected', a);
    return { ok: true };
  }

  const existing = await PendingAction.findOne({ actionId, customerId }).lean();
  if (!existing) return { ok: false, code: 'not_found' };
  if (existing.status === 'rejected') return { ok: true, alreadyRejected: true };
  return { ok: false, code: existing.status };
}