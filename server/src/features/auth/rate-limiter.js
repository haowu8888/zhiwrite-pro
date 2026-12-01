import { tooManyRequests } from '../../shared/errors.js';

const PRUNE_THRESHOLD = 1000;

// 单进程内存限流：重启即清零，只用于拦截暴力尝试，不作为计费依据。
export function createRateLimiter({ limit, windowMs, message, now = Date.now }) {
  const buckets = new Map();

  function prune(current) {
    if (buckets.size < PRUNE_THRESHOLD) return;
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= current) buckets.delete(key);
    }
  }

  return {
    hit(key) {
      const current = now();
      prune(current);
      const bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= current) {
        buckets.set(key, { count: 1, resetAt: current + windowMs });
        return;
      }
      if (bucket.count >= limit) {
        throw tooManyRequests(message);
      }
      bucket.count += 1;
    },

    reset(key) {
      buckets.delete(key);
    }
  };
}
