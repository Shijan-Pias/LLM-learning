import { timingSafeEqual } from 'node:crypto';

export function requireAdmin(req, res, next) {
  const key = process.env.ADMIN_KEY;
  if (!key) {
    return res.status(500).json({ error: 'ADMIN_KEY is not set on the server' });
  }

  const given = Buffer.from(String(req.get('x-admin-key') ?? ''));
  const expected = Buffer.from(key);

  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}