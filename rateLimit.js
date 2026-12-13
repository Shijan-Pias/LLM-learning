export function makeLimiter({ windowMs, max }) {
  const buckets = new Map();

  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, b] of buckets) {
      if (b.resetAt <= now) buckets.delete(key);
    }
  }, windowMs);
  timer.unref();

  return {
    hit(key) {
      const now = Date.now();
      let b = buckets.get(key);
      if (!b || b.resetAt <= now) {
        b = { count: 0, resetAt: now + windowMs };
        buckets.set(key, b);
      }
      b.count += 1;
      return {
        allowed: b.count <= max,
        count: b.count,
        retryAfter: Math.max(1, Math.ceil((b.resetAt - now) / 1000)),
      };
    },
  };
}