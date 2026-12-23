/**
 * Settlement-bound concurrency limiter. Each acquired slot returns an idempotent
 * release function that MUST be attached to the underlying async operation's
 * settlement (`.finally(release)`), never prematurely on a caller timeout.
 */
export interface ConcurrencyGuard {
  tryAcquire: () => (() => void) | null;
  getInFlight: () => number;
}

export function createConcurrencyGuard(maxConcurrent: number): ConcurrencyGuard {
  const limit = Math.max(1, Math.floor(maxConcurrent));
  let inFlight = 0;

  return {
    tryAcquire() {
      if (inFlight >= limit) return null;
      inFlight += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        inFlight = Math.max(0, inFlight - 1);
      };
    },
    getInFlight() {
      return inFlight;
    },
  };
}

/**
 * Extracts a client IP for rate limiting without blindly trusting spoofed leading
 * X-Forwarded-For entries. Only trusts up to `trustProxyHops` rightmost proxy hops.
 */
export function resolveTrustedClientIp(params: {
  remoteAddress?: string | null;
  xForwardedFor?: string | string[] | null;
  trustProxyHops: number;
}): string {
  const fallback = (params.remoteAddress ?? '').trim() || 'unknown';
  const hops = Math.max(0, Math.floor(params.trustProxyHops));
  if (hops === 0) return fallback;

  const rawHeader = Array.isArray(params.xForwardedFor)
    ? params.xForwardedFor.join(',')
    : params.xForwardedFor ?? '';
  const chain = rawHeader
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  if (chain.length === 0) return fallback;

  // Walk from the rightmost trusted proxy hop backward; ignore spoofed left entries
  const index = Math.max(0, chain.length - hops);
  const candidate = chain[index];
  if (!candidate || !/^[a-fA-F0-9.:[\]]+$/.test(candidate)) {
    return fallback;
  }
  return candidate;
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  /** Maximum tracked distinct client keys to bound memory under high-cardinality IP scans */
  maxBuckets?: number;
}

export interface RateLimiter {
  allow: (clientKey: string, now?: number) => boolean;
  getBucketCount: () => number;
}

/**
 * In-memory sliding-window rate limiter with expired-bucket pruning and a strict
 * upper bound on tracked keys. Process restarts clear state (document for single-node
 * vs shared Redis/store deployments).
 */
export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const windowMs = Math.max(1, options.windowMs);
  const maxRequests = Math.max(1, Math.floor(options.maxRequests));
  const maxBuckets = Math.max(10, Math.floor(options.maxBuckets ?? 1000));
  const buckets = new Map<string, number[]>();

  function prune(now: number) {
    for (const [k, list] of buckets.entries()) {
      const kept = list.filter((ts) => now - ts < windowMs);
      if (kept.length === 0) buckets.delete(k);
      else buckets.set(k, kept);
    }
    while (buckets.size > maxBuckets) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  return {
    allow(clientKey: string, now = Date.now()): boolean {
      const prev = buckets.get(clientKey) ?? [];
      const active = prev.filter((ts) => now - ts < windowMs);
      if (active.length >= maxRequests) {
        buckets.set(clientKey, active);
        return false;
      }
      active.push(now);
      // Re-insert so Map iteration order approximates recency
      buckets.delete(clientKey);
      buckets.set(clientKey, active);
      if (buckets.size > maxBuckets) {
        prune(now);
      }
      return true;
    },
    getBucketCount() {
      return buckets.size;
    },
  };
}

