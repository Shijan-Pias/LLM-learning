import 'dotenv/config';
import { createHmac, timingSafeEqual } from 'node:crypto';

const toB64 = (data) => Buffer.from(data).toString('base64url');
const fromB64 = (text) => Buffer.from(text, 'base64url');

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 16) {
    throw new Error('AUTH_SECRET is missing or too short (min 16 characters)');
  }
  return s;
}

const signature = (data) => createHmac('sha256', secret()).update(data).digest();

export function signToken(customerId, ttlSeconds = 3600) {
  const payload = toB64(
    JSON.stringify({ sub: customerId, exp: Math.floor(Date.now() / 1000) + ttlSeconds })
  );
  return `${payload}.${toB64(signature(payload))}`;
}

export function verifyToken(token) {
  if (typeof token !== 'string') return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;

  const expected = signature(payload);
  const given = fromB64(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  try {
    const data = JSON.parse(fromB64(payload).toString('utf8'));
    if (typeof data.sub !== 'string' || !data.sub) return null;
    if (typeof data.exp !== 'number' || data.exp < Date.now() / 1000) return null;
    return { customerId: data.sub };
  } catch {
    return null;
  }
}