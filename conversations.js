import { randomUUID } from 'node:crypto';
import { Conversation } from './models/Conversation.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getHistory(sessionId) {
  const convo = await Conversation.findOne({ sessionId }).lean();
  return convo ? convo.messages.map(({ role, content }) => ({ role, content })) : [];
}

export async function appendMessages(sessionId, newMessages, ownerId = null) {
  await Conversation.updateOne(
    { sessionId },
    {
      $push: { messages: { $each: newMessages } },
      $setOnInsert: { customerId: ownerId ?? null },
    },
    { upsert: true }
  );
}

// ব্যবহারকারীর দেওয়া sessionId শুধু তখনই চলবে, যদি সেটা নতুন হয় বা তার নিজের হয়
export async function ownedSessionId(incoming, ownerId = null) {
  if (typeof incoming !== 'string' || !UUID_RE.test(incoming)) return randomUUID();

  const doc = await Conversation.findOne({ sessionId: incoming }, { customerId: 1 }).lean();
  if (!doc) return incoming;

  return (doc.customerId ?? null) === (ownerId ?? null) ? incoming : randomUUID();
}