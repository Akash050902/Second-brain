import "server-only";

interface WindowBucket {
  timestamps: number[];
}

const buckets = new Map<string, WindowBucket>();
const WINDOW_MS = 60_000;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Sliding-window in-memory rate limiter for single-instance deployment.
 * Keys should be non-secret identifiers (e.g., pairing token UUID or IP).
 */
export function checkRateLimit(key: string, maxPerMinute: number): RateLimitResult {
  const limit = Number.isFinite(maxPerMinute) && maxPerMinute > 0 ? maxPerMinute : 60;
  const now = Date.now();
  const cutoff = now - WINDOW_MS;

  const existing = buckets.get(key) ?? { timestamps: [] };
  const recent = existing.timestamps.filter((ts) => ts > cutoff);

  if (recent.length >= limit) {
    const oldest = recent[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000));
    buckets.set(key, { timestamps: recent });
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  recent.push(now);
  buckets.set(key, { timestamps: recent });

  // Opportunistic cleanup to keep map bounded
  if (buckets.size > 500) {
    for (const [k, bucket] of buckets.entries()) {
      if (bucket.timestamps.every((ts) => ts <= cutoff)) {
        buckets.delete(k);
      }
    }
  }

  return {
    allowed: true,
    remaining: Math.max(0, limit - recent.length),
    retryAfterSeconds: 0,
  };
}
